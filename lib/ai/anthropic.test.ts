import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { callAnthropic } from './anthropic';
import { AI_MAX_TOKENS } from './constants';
import { ProviderError, TruncationError } from './errors';
import type { ProviderConfigState } from '../store';

const CONFIG: ProviderConfigState = {
  __v: 1,
  provider: 'anthropic',
  baseUrl: '',
  apiKey: 'sk-test',
  model: 'claude-test-1',
};

function jsonResponse(body: unknown, init: ResponseInit = { status: 200 }): Response {
  return new Response(JSON.stringify(body), {
    ...init,
    headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
  });
}

interface CapturedRequest {
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

type FetchInput = string | URL | Request;

function captureRequest(input: FetchInput, init: RequestInit | undefined): CapturedRequest {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  const headersInit = init?.headers ?? {};
  const headers: Record<string, string> = {};
  if (headersInit instanceof Headers) {
    headersInit.forEach((v, k) => {
      headers[k.toLowerCase()] = v;
    });
  } else if (Array.isArray(headersInit)) {
    for (const [k, v] of headersInit) headers[k.toLowerCase()] = v;
  } else {
    for (const [k, v] of Object.entries(headersInit as Record<string, string>)) {
      headers[k.toLowerCase()] = v;
    }
  }
  const rawBody = init?.body;
  const body = typeof rawBody === 'string' ? JSON.parse(rawBody) : rawBody;
  return { url, headers, body };
}

describe('lib/ai/anthropic — callAnthropic (design §A7)', () => {
  const fetchSpy = vi.spyOn(globalThis, 'fetch');

  beforeEach(() => {
    fetchSpy.mockReset();
  });

  afterEach(() => {
    fetchSpy.mockReset();
  });

  it('happy path: posts to /v1/messages with required headers and parses the fenced block', async () => {
    let captured: CapturedRequest | null = null;
    fetchSpy.mockImplementation(async (input, init) => {
      captured = captureRequest(input, init);
      return jsonResponse({
        content: [{ text: '```mermaid\nflowchart TD\nA-->B\n```' }],
        stop_reason: 'end_turn',
      });
    });

    const result = await callAnthropic(CONFIG, 'draw a flow A to B');

    expect(result).toEqual({ mermaid: 'flowchart TD\nA-->B', type: 'flowchart' });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(captured).not.toBeNull();
    const c = captured as unknown as CapturedRequest;
    expect(c.url).toBe('https://api.anthropic.com/v1/messages');
    expect(c.headers['x-api-key']).toBe('sk-test');
    expect(c.headers['anthropic-version']).toBe('2023-06-01');
    expect(c.headers['anthropic-dangerous-direct-browser-access']).toBe('true');
    expect(c.headers['content-type']).toBe('application/json');

    const body = c.body as {
      model: string;
      max_tokens: number;
      system: string;
      messages: Array<{ role: string; content: string }>;
    };
    expect(body.model).toBe('claude-test-1');
    expect(body.max_tokens).toBe(AI_MAX_TOKENS);
    expect(typeof body.system).toBe('string');
    expect(body.system.length).toBeGreaterThan(0);
    expect(body.messages).toEqual([{ role: 'user', content: 'draw a flow A to B' }]);
  });

  it('parse-failure retry: second POST includes prior assistant turn and corrective user turn', async () => {
    const captured: CapturedRequest[] = [];
    fetchSpy.mockImplementation(async (input, init) => {
      captured.push(captureRequest(input, init));
      if (captured.length === 1) {
        return jsonResponse({
          content: [{ text: 'sorry, no diagram here — just prose.' }],
          stop_reason: 'end_turn',
        });
      }
      return jsonResponse({
        content: [{ text: '```mermaid\nflowchart TD\nX-->Y\n```' }],
        stop_reason: 'end_turn',
      });
    });

    const result = await callAnthropic(CONFIG, 'draw something');

    expect(result).toEqual({ mermaid: 'flowchart TD\nX-->Y', type: 'flowchart' });
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    const secondBody = captured[1].body as {
      messages: Array<{ role: string; content: string }>;
      system: string;
    };
    expect(secondBody.messages).toHaveLength(3);
    expect(secondBody.messages[0]).toEqual({ role: 'user', content: 'draw something' });
    expect(secondBody.messages[1].role).toBe('assistant');
    expect(secondBody.messages[1].content).toBe('sorry, no diagram here — just prose.');
    expect(secondBody.messages[2].role).toBe('user');
    expect(secondBody.messages[2].content).toMatch(/fenced ```mermaid/);
    // System prompt unchanged across both attempts (design §K7).
    const firstBody = captured[0].body as { system: string };
    expect(secondBody.system).toBe(firstBody.system);
  });

  it('200 error envelope: throws ProviderError with kind="error" and no retry', async () => {
    fetchSpy.mockImplementation(async () =>
      jsonResponse({
        type: 'error',
        error: { type: 'rate_limit_error', message: 'rate limited' },
      }),
    );

    await expect(callAnthropic(CONFIG, 'prompt')).rejects.toMatchObject({
      name: 'ProviderError',
      kind: 'error',
      message: expect.stringContaining('rate limited'),
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('truncation: stop_reason="max_tokens" throws TruncationError; no retry', async () => {
    fetchSpy.mockImplementation(async () =>
      jsonResponse({
        content: [{ text: '```mermaid\nflowchart TD\nA-->B' }],
        stop_reason: 'max_tokens',
      }),
    );

    await expect(callAnthropic(CONFIG, 'prompt')).rejects.toBeInstanceOf(TruncationError);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('HTTP error: 401 throws ProviderError; no retry', async () => {
    fetchSpy.mockImplementation(async () =>
      jsonResponse(
        { error: { type: 'authentication_error', message: 'invalid api key' } },
        { status: 401 },
      ),
    );

    await expect(callAnthropic(CONFIG, 'prompt')).rejects.toBeInstanceOf(ProviderError);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
