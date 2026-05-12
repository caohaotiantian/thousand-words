/**
 * Anthropic AI client.
 *
 * Anchors:
 *  - Design §K4 — literal request/response shape.
 *  - Design §K7 — system prompt, parse-failure retry with prior assistant turn
 *    (budget = 1).
 *  - Design §K7a — `stop_reason: 'max_tokens'` is a non-retryable truncation.
 *  - Design §A7 — eight assertion rows pinned in `anthropic.test.ts`.
 */

import { AI_MAX_TOKENS } from './constants';
import { parseFencedMermaid } from './parse';
import { MermaidParseError, ProviderError, TruncationError } from './errors';
import type { ProviderConfigState } from '../store';

/**
 * System prompt shared by both providers. Tells the model to output only a
 * fenced ```mermaid block and to pick the diagram type that best matches the
 * user's request. Wording chosen for K7's parseability invariant.
 */
export const ANTHROPIC_SYSTEM_PROMPT =
  'You are a diagram drafting assistant. Choose the Mermaid diagram type ' +
  "(flowchart, sequenceDiagram, classDiagram, stateDiagram-v2, erDiagram, " +
  "C4Context, mindmap, gitGraph, block-beta, architecture-beta, pie, " +
  "sankey-beta, xychart-beta, quadrantChart, gantt, journey, timeline, " +
  "radar, packet-beta, requirementDiagram, kanban) that best fits the " +
  "user's request and the supplied references. Reply with ONLY a single " +
  'fenced ```mermaid block — no prose before or after. The first non-empty ' +
  "line inside the block MUST be the Mermaid type token (e.g. `flowchart " +
  'TD`).';

const RETRY_USER_MESSAGE =
  'Your previous response was not a valid fenced mermaid block. Reply with ' +
  'only a single fenced ```mermaid block, nothing else.';

interface AnthropicMessage {
  role: 'user' | 'assistant';
  content: string;
}

interface AnthropicRequestBody {
  model: string;
  max_tokens: number;
  system: string;
  messages: AnthropicMessage[];
}

interface AnthropicSuccess {
  content: Array<{ text: string }>;
  stop_reason: string;
}

interface AnthropicErrorEnvelope {
  type: 'error';
  error: { type: string; message: string };
}

interface AnthropicHttpError {
  error?: { type?: string; message?: string };
}

function isErrorEnvelope(body: unknown): body is AnthropicErrorEnvelope {
  return (
    typeof body === 'object' &&
    body !== null &&
    (body as { type?: unknown }).type === 'error' &&
    typeof (body as { error?: unknown }).error === 'object'
  );
}

async function postOnce(
  url: string,
  apiKey: string,
  body: AnthropicRequestBody,
): Promise<string> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify(body),
    });
  } catch (err) {
    // Browser fetch threw before getting a response: CORS preflight failed,
    // CSP blocked the connection, DNS / network unreachable, or the URL is
    // malformed. Wrap with the target so the UI can surface it.
    const detail = err instanceof Error ? err.message : String(err);
    throw new ProviderError(
      'network',
      `Could not reach ${url}: ${detail}. Check the base URL in the provider config, CSP, and network reachability.`,
    );
  }

  // Parse body once; both success and error paths read it.
  const parsed: unknown = await response.json();

  if (!response.ok) {
    const err = parsed as AnthropicHttpError;
    const kind = err.error?.type ?? `http_${response.status}`;
    const message = err.error?.message ?? `HTTP ${response.status}`;
    throw new ProviderError(kind, message);
  }

  if (isErrorEnvelope(parsed)) {
    // 200 with error envelope. Design §K4: throw ProviderError('error', ...).
    // The kind carries the top-level discriminator per design §A7 row.
    throw new ProviderError('error', parsed.error.message);
  }

  const success = parsed as AnthropicSuccess;
  if (success.stop_reason === 'max_tokens') {
    throw new TruncationError();
  }

  // content[0].text per design §K4.
  return success.content[0].text;
}

export async function callAnthropic(
  config: ProviderConfigState,
  prompt: string,
): Promise<{ mermaid: string; type: string }> {
  const base = config.baseUrl.length > 0 ? config.baseUrl : 'https://api.anthropic.com';
  const url = `${base}/v1/messages`;

  const firstBody: AnthropicRequestBody = {
    model: config.model,
    max_tokens: AI_MAX_TOKENS,
    system: ANTHROPIC_SYSTEM_PROMPT,
    messages: [{ role: 'user', content: prompt }],
  };

  const firstText = await postOnce(url, config.apiKey, firstBody);
  const firstParsed = parseFencedMermaid(firstText);
  if (firstParsed !== null) return firstParsed;

  // K7 retry: include prior assistant turn + corrective user turn.
  const retryBody: AnthropicRequestBody = {
    model: config.model,
    max_tokens: AI_MAX_TOKENS,
    system: ANTHROPIC_SYSTEM_PROMPT,
    messages: [
      { role: 'user', content: prompt },
      { role: 'assistant', content: firstText },
      { role: 'user', content: RETRY_USER_MESSAGE },
    ],
  };

  const retryText = await postOnce(url, config.apiKey, retryBody);
  const retryParsed = parseFencedMermaid(retryText);
  if (retryParsed !== null) return retryParsed;

  throw new MermaidParseError(retryText);
}
