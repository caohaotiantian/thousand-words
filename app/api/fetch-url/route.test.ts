/**
 * URL fetch route (design D11, §K5b, acceptance A8 — all 10 branches).
 *
 * Strategy: call the route's exported `POST` directly with a `Request`. We
 * spy on `globalThis.fetch` to mock the upstream. For the timeout branch we
 * use vitest fake timers and a never-resolving fetch.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { POST } from './route';

function makeRequest(body: unknown): Request {
  return new Request('http://localhost/api/fetch-url', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function makeUpstream(
  body: string,
  contentType: string,
  status = 200,
): Response {
  return new Response(body, {
    status,
    headers: { 'content-type': contentType },
  });
}

type FetchFn = typeof globalThis.fetch;

describe('POST /api/fetch-url', () => {
  let fetchSpy: ReturnType<typeof vi.fn<FetchFn>> & FetchFn;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    fetchSpy = vi.fn<FetchFn>() as ReturnType<typeof vi.fn<FetchFn>> & FetchFn;
    globalThis.fetch = fetchSpy;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.useRealTimers();
  });

  it('1. HTML happy: strips scripts and extracts <title> + visible text', async () => {
    fetchSpy.mockResolvedValueOnce(
      makeUpstream(
        '<html><head><title>X</title></head><body><script>alert(1)</script><p>Hello</p></body></html>',
        'text/html',
      ),
    );
    const res = await POST(makeRequest({ url: 'https://example.com/' }));
    expect(res.status).toBe(200);
    const data = (await res.json()) as { title: string; text: string };
    expect(data.title).toBe('X');
    expect(data.text).toBe('Hello');
  });

  it('2. XHTML: same stripper runs on application/xhtml+xml', async () => {
    fetchSpy.mockResolvedValueOnce(
      makeUpstream(
        '<html><head><title>Y</title></head><body><script>x</script><p>Hi</p></body></html>',
        'application/xhtml+xml',
      ),
    );
    const res = await POST(makeRequest({ url: 'https://example.com/' }));
    const data = (await res.json()) as { title: string; text: string };
    expect(data.title).toBe('Y');
    expect(data.text).toBe('Hi');
  });

  it('3. Plain text: returns raw body, empty title', async () => {
    fetchSpy.mockResolvedValueOnce(makeUpstream('Hello\nworld', 'text/plain'));
    const res = await POST(makeRequest({ url: 'https://example.com/' }));
    const data = (await res.json()) as { title: string; text: string };
    expect(data.title).toBe('');
    expect(data.text).toBe('Hello\nworld');
  });

  it('4. Markdown: returns raw body, empty title', async () => {
    fetchSpy.mockResolvedValueOnce(
      makeUpstream('# H\n\nbody', 'text/markdown'),
    );
    const res = await POST(makeRequest({ url: 'https://example.com/' }));
    const data = (await res.json()) as { title: string; text: string };
    expect(data.title).toBe('');
    expect(data.text).toBe('# H\n\nbody');
  });

  it('5. JSON: pretty-prints with 2-space indent, empty title', async () => {
    fetchSpy.mockResolvedValueOnce(
      makeUpstream('{"a":1}', 'application/json'),
    );
    const res = await POST(makeRequest({ url: 'https://example.com/' }));
    const data = (await res.json()) as { title: string; text: string };
    expect(data.title).toBe('');
    expect(data.text).toBe('{\n  "a": 1\n}');
  });

  it('6. Unsupported content-type → 415', async () => {
    fetchSpy.mockResolvedValueOnce(
      makeUpstream('binary', 'application/octet-stream'),
    );
    const res = await POST(makeRequest({ url: 'https://example.com/' }));
    expect(res.status).toBe(415);
    const data = (await res.json()) as { error: string };
    expect(data.error).toMatch(/^unsupported content-type:/);
  });

  it('7. 50k truncation: HTML body > 50k ends with the truncation marker', async () => {
    const big = 'a'.repeat(60_000);
    fetchSpy.mockResolvedValueOnce(
      makeUpstream(`<html><body><p>${big}</p></body></html>`, 'text/html'),
    );
    const res = await POST(makeRequest({ url: 'https://example.com/' }));
    const data = (await res.json()) as { text: string };
    expect(data.text.endsWith('…[truncated]')).toBe(true);
  });

  it('8. Non-2xx upstream → 502 with upstream:<code>', async () => {
    fetchSpy.mockResolvedValueOnce(makeUpstream('boom', 'text/plain', 500));
    const res = await POST(makeRequest({ url: 'https://example.com/' }));
    expect(res.status).toBe(502);
    const data = (await res.json()) as { error: string };
    expect(data.error).toBe('upstream:500');
  });

  it('9. Invalid URL → 400 with "invalid url"', async () => {
    const res = await POST(makeRequest({ url: 'not a real url' }));
    expect(res.status).toBe(400);
    const data = (await res.json()) as { error: string };
    expect(data.error).toBe('invalid url');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('10. Upstream timeout (>10s) → 504', async () => {
    vi.useFakeTimers();
    // Never-resolving fetch that respects the AbortSignal: when the signal
    // aborts, the promise rejects with an AbortError.
    fetchSpy.mockImplementationOnce(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          });
        }),
    );
    const promise = POST(makeRequest({ url: 'https://example.com/' }));
    // Advance past the 10s timeout.
    await vi.advanceTimersByTimeAsync(10_001);
    const res = await promise;
    expect(res.status).toBe(504);
  });
});
