/**
 * OpenAI AI client.
 *
 * Anchors:
 *  - Design §K4 — literal request/response shape.
 *  - Design §K7 — system prompt + parse-failure retry with assistant turn.
 *  - Design §K7a — `finish_reason: 'length'` is a non-retryable truncation.
 *  - Design §A7 — OpenAI assertion rows.
 */

import { AI_MAX_TOKENS } from './constants';
import { parseFencedMermaid } from './parse';
import { MermaidParseError, ProviderError, TruncationError } from './errors';
import type { ProviderConfigState } from '../store';

/**
 * System prompt for OpenAI. Same instructions as the Anthropic system
 * prompt; the wording is duplicated rather than shared so each provider
 * module is self-contained (design §K4 — "two explicit code paths").
 */
export const OPENAI_SYSTEM_PROMPT =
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

interface OpenAIMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface OpenAIRequestBody {
  model: string;
  max_tokens: number;
  messages: OpenAIMessage[];
}

interface OpenAISuccess {
  choices: Array<{
    message: { content: string };
    finish_reason: string;
  }>;
}

interface OpenAIHttpError {
  error?: { type?: string; message?: string };
}

async function postOnce(
  url: string,
  apiKey: string,
  body: OpenAIRequestBody,
): Promise<{ content: string; finishReason: string }> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(body),
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new ProviderError(
      'network',
      `Could not reach ${url}: ${detail}. Check the base URL in the provider config, CSP, and network reachability.`,
    );
  }

  const parsed: unknown = await response.json();

  if (!response.ok) {
    const err = parsed as OpenAIHttpError;
    const kind = err.error?.type ?? `http_${response.status}`;
    const message = err.error?.message ?? `HTTP ${response.status}`;
    throw new ProviderError(kind, message);
  }

  const success = parsed as OpenAISuccess;
  const choice = success.choices[0];
  const finishReason = choice.finish_reason;

  if (finishReason === 'length') {
    throw new TruncationError();
  }
  if (finishReason === 'content_filter') {
    throw new ProviderError(
      'content_filter',
      'The provider blocked this response by content filter.',
    );
  }

  return { content: choice.message.content, finishReason };
}

export async function callOpenAI(
  config: ProviderConfigState,
  prompt: string,
): Promise<{ mermaid: string; type: string }> {
  const base = config.baseUrl.length > 0 ? config.baseUrl : 'https://api.openai.com';
  const url = `${base}/v1/chat/completions`;

  const firstBody: OpenAIRequestBody = {
    model: config.model,
    max_tokens: AI_MAX_TOKENS,
    messages: [
      { role: 'system', content: OPENAI_SYSTEM_PROMPT },
      { role: 'user', content: prompt },
    ],
  };

  const firstResp = await postOnce(url, config.apiKey, firstBody);
  const firstParsed = parseFencedMermaid(firstResp.content);
  if (firstParsed !== null) return firstParsed;

  // K7 retry: append assistant + corrective user turn after the system turn.
  const retryBody: OpenAIRequestBody = {
    model: config.model,
    max_tokens: AI_MAX_TOKENS,
    messages: [
      { role: 'system', content: OPENAI_SYSTEM_PROMPT },
      { role: 'user', content: prompt },
      { role: 'assistant', content: firstResp.content },
      { role: 'user', content: RETRY_USER_MESSAGE },
    ],
  };

  const retryResp = await postOnce(url, config.apiKey, retryBody);
  const retryParsed = parseFencedMermaid(retryResp.content);
  if (retryParsed !== null) return retryParsed;

  throw new MermaidParseError(retryResp.content);
}
