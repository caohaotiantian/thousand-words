import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { callOpenAI } from './openai';
import { AI_MAX_TOKENS } from './constants';
import { TruncationError } from './errors';
import type { ProviderConfigState } from '../store';

const CONFIG: ProviderConfigState = {
  __v: 1,
  provider: 'openai',
  baseUrl: '',
  apiKey: 'sk-openai-test',
  model: 'gpt-test-1',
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

describe('lib/ai/openai — callOpenAI (design §A7)', () => {
  const fetchSpy = vi.spyOn(globalThis, 'fetch');

  beforeEach(() => {
    fetchSpy.mockReset();
  });

  afterEach(() => {
    fetchSpy.mockReset();
  });

  it('happy path: posts to /v1/chat/completions with Bearer auth and parses the fenced block', async () => {
    let captured: CapturedRequest | null = null;
    fetchSpy.mockImplementation(async (input, init) => {
      captured = captureRequest(input, init);
      return jsonResponse({
        choices: [
          {
            message: { content: '```mermaid\nflowchart TD\nA-->B\n```' },
            finish_reason: 'stop',
          },
        ],
      });
    });

    const result = await callOpenAI(CONFIG, 'draw a flow A to B');

    expect(result).toEqual({ mermaid: 'flowchart TD\nA-->B', type: 'flowchart' });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const c = captured as unknown as CapturedRequest;
    expect(c.url).toBe('https://api.openai.com/v1/chat/completions');
    expect(c.headers['authorization']).toBe('Bearer sk-openai-test');
    expect(c.headers['content-type']).toBe('application/json');

    const body = c.body as {
      model: string;
      max_tokens: number;
      messages: Array<{ role: string; content: string }>;
    };
    expect(body.model).toBe('gpt-test-1');
    expect(body.max_tokens).toBe(AI_MAX_TOKENS);
    expect(body.messages).toHaveLength(2);
    expect(body.messages[0].role).toBe('system');
    expect(body.messages[0].content.length).toBeGreaterThan(0);
    expect(body.messages[1]).toEqual({ role: 'user', content: 'draw a flow A to B' });
  });

  it('parse-failure retry: second POST has [system, user, assistant, user-correction]', async () => {
    const captured: CapturedRequest[] = [];
    fetchSpy.mockImplementation(async (input, init) => {
      captured.push(captureRequest(input, init));
      if (captured.length === 1) {
        return jsonResponse({
          choices: [
            {
              message: { content: 'no diagram, just prose.' },
              finish_reason: 'stop',
            },
          ],
        });
      }
      return jsonResponse({
        choices: [
          {
            message: { content: '```mermaid\nflowchart TD\nX-->Y\n```' },
            finish_reason: 'stop',
          },
        ],
      });
    });

    const result = await callOpenAI(CONFIG, 'draw something');
    expect(result).toEqual({ mermaid: 'flowchart TD\nX-->Y', type: 'flowchart' });
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    const firstBody = captured[0].body as { messages: Array<{ role: string; content: string }> };
    const secondBody = captured[1].body as { messages: Array<{ role: string; content: string }> };
    expect(secondBody.messages).toHaveLength(4);
    expect(secondBody.messages[0].role).toBe('system');
    expect(secondBody.messages[0].content).toBe(firstBody.messages[0].content);
    expect(secondBody.messages[1]).toEqual({ role: 'user', content: 'draw something' });
    expect(secondBody.messages[2].role).toBe('assistant');
    expect(secondBody.messages[2].content).toBe('no diagram, just prose.');
    expect(secondBody.messages[3].role).toBe('user');
    expect(secondBody.messages[3].content).toMatch(/fenced ```mermaid/);
  });

  it('length truncation: finish_reason="length" throws TruncationError; no retry', async () => {
    fetchSpy.mockImplementation(async () =>
      jsonResponse({
        choices: [
          {
            message: { content: '```mermaid\nflowchart TD\nA-->B' },
            finish_reason: 'length',
          },
        ],
      }),
    );

    await expect(callOpenAI(CONFIG, 'prompt')).rejects.toBeInstanceOf(TruncationError);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('content filter: finish_reason="content_filter" throws ProviderError', async () => {
    fetchSpy.mockImplementation(async () =>
      jsonResponse({
        choices: [
          {
            message: { content: '' },
            finish_reason: 'content_filter',
          },
        ],
      }),
    );

    await expect(callOpenAI(CONFIG, 'prompt')).rejects.toMatchObject({
      name: 'ProviderError',
      kind: 'content_filter',
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('HTTP error: 429 throws ProviderError; no retry', async () => {
    fetchSpy.mockImplementation(async () =>
      jsonResponse({ error: { message: 'rate limited' } }, { status: 429 }),
    );

    await expect(callOpenAI(CONFIG, 'prompt')).rejects.toMatchObject({
      name: 'ProviderError',
      message: expect.stringContaining('rate limited'),
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
