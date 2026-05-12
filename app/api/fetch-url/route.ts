/**
 * `/api/fetch-url` — server-side URL fetch + content-type dispatch.
 *
 * Anchors:
 *  - Design D11 (CORS bypass route).
 *  - Design §K5b (content-type dispatch policy, 10s timeout, 50k cap).
 *  - Acceptance A8 (10 branches).
 *
 * Contract:
 *  - POST `{ url: string }`.
 *  - 200 `{ title: string, text: string }` on success.
 *  - 400 `{ error: 'invalid url' }` for unparseable URLs.
 *  - 415 `{ error: 'unsupported content-type: <type>' }` for non-text bodies.
 *  - 502 `{ error: 'upstream:<status>' }` for non-2xx upstream.
 *  - 504 on >10s upstream timeout.
 */

import { parse as parseHtml, type HTMLElement } from 'node-html-parser';

const MAX_TEXT_CHARS = 50_000;
const TRUNCATION_MARKER = '…[truncated]';
const FETCH_TIMEOUT_MS = 10_000;

const DROP_TAGS = new Set([
  'script',
  'style',
  'noscript',
  'svg',
  'canvas',
  'iframe',
]);

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function capText(text: string): string {
  if (text.length <= MAX_TEXT_CHARS) return text;
  return text.slice(0, MAX_TEXT_CHARS - TRUNCATION_MARKER.length) + TRUNCATION_MARKER;
}

function isValidUrl(input: string): boolean {
  try {
    const u = new URL(input);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

/** Strip <script>/<style>/etc, then extract title + visible text. */
function stripHtml(body: string): { title: string; text: string } {
  const root = parseHtml(body);
  // Remove drop-listed subtrees in place.
  for (const tag of DROP_TAGS) {
    for (const el of root.querySelectorAll(tag)) {
      el.remove();
    }
  }
  const titleEl = root.querySelector('title');
  const title = titleEl ? titleEl.text.trim() : '';

  // Prefer <body> if present, otherwise walk the root.
  const bodyEl = (root.querySelector('body') as HTMLElement | null) ?? root;
  const raw = bodyEl.text ?? '';
  // Collapse whitespace runs to single spaces; preserve paragraph breaks
  // (a double newline survives because we only collapse within-line spaces).
  const collapsed = raw
    .split(/\n{2,}/)
    .map((para) => para.replace(/\s+/g, ' ').trim())
    .filter((para) => para.length > 0)
    .join('\n\n');
  return { title, text: collapsed };
}

function dispatchByContentType(
  contentType: string,
  body: string,
): { ok: true; title: string; text: string } | { ok: false; type: string } {
  // The header may include parameters (e.g. "text/html; charset=utf-8"); we
  // only care about the media type.
  const mediaType = contentType.split(';')[0].trim().toLowerCase();
  if (mediaType === 'text/html' || mediaType === 'application/xhtml+xml') {
    const { title, text } = stripHtml(body);
    return { ok: true, title, text: capText(text) };
  }
  if (mediaType === 'text/plain' || mediaType === 'text/markdown') {
    return { ok: true, title: '', text: capText(body) };
  }
  if (mediaType === 'application/json') {
    let pretty: string;
    try {
      pretty = JSON.stringify(JSON.parse(body), null, 2);
    } catch {
      pretty = body;
    }
    return { ok: true, title: '', text: capText(pretty) };
  }
  return { ok: false, type: mediaType };
}

export async function POST(req: Request): Promise<Response> {
  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    return jsonResponse({ error: 'invalid url' }, 400);
  }
  const url =
    payload !== null && typeof payload === 'object'
      ? (payload as { url?: unknown }).url
      : undefined;
  if (typeof url !== 'string' || !isValidUrl(url)) {
    return jsonResponse({ error: 'invalid url' }, 400);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  let upstream: Response;
  try {
    upstream = await fetch(url, { signal: controller.signal });
  } catch (err) {
    clearTimeout(timer);
    const e = err as { name?: string };
    if (e?.name === 'AbortError') {
      return jsonResponse({ error: 'upstream timeout' }, 504);
    }
    return jsonResponse({ error: 'upstream:fetch-failed' }, 502);
  }
  clearTimeout(timer);

  if (!upstream.ok) {
    return jsonResponse({ error: `upstream:${upstream.status}` }, 502);
  }

  const contentType = upstream.headers.get('content-type') ?? '';
  const body = await upstream.text();
  const result = dispatchByContentType(contentType, body);
  if (!result.ok) {
    return jsonResponse(
      { error: `unsupported content-type: ${result.type}` },
      415,
    );
  }
  return jsonResponse({ title: result.title, text: result.text }, 200);
}
