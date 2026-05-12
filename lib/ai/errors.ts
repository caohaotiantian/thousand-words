/**
 * Typed errors emitted by the AI client.
 *
 * Anchors:
 *  - Design §K4 — `ProviderError` (200-error envelope + HTTP error).
 *  - Design §K7  — `MermaidParseError` (raised after the parse-retry is also
 *    unparseable).
 *  - Design §K7a — `TruncationError` (raised on `stop_reason: 'max_tokens'`
 *    or `finish_reason: 'length'`; no retry).
 */

/**
 * Raised when the model's response (and the retry) had no parseable
 * fenced ```mermaid block. Carries the raw assistant text so the UI can
 * surface it under an error banner.
 */
export class MermaidParseError extends Error {
  readonly rawText: string;
  constructor(rawText: string, message = 'Could not parse a fenced mermaid block from the model response.') {
    super(message);
    this.name = 'MermaidParseError';
    this.rawText = rawText;
  }
}

/**
 * Raised when the model truncated the response at its output cap.
 * The message is user-facing per design §K7a.
 */
export class TruncationError extends Error {
  constructor(
    message = "Diagram too complex for the configured model's output budget — simplify the prompt or use a model with larger output capacity.",
  ) {
    super(message);
    this.name = 'TruncationError';
  }
}

/**
 * Raised on a 200-error envelope (Anthropic), `content_filter` finish
 * (OpenAI), or any non-2xx HTTP response. `kind` carries the provider's
 * error-type token (e.g. `rate_limit_error`, `content_filter`, `error`,
 * `authentication_error`, `http_<status>`). `message` is the provider's
 * user-facing message string.
 */
export class ProviderError extends Error {
  readonly kind: string;
  constructor(kind: string, message: string) {
    super(message);
    this.name = 'ProviderError';
    this.kind = kind;
  }
}
