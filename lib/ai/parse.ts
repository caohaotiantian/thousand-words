/**
 * Fenced mermaid block extractor.
 *
 * Anchors:
 *  - Design §K7 — system prompt instructs the model to output only a fenced
 *    ```mermaid block; this parser extracts the first such block.
 *  - Design §A7 — happy-path assertions on parsed `{mermaid, type}`.
 *
 * Behavior:
 *  - Returns the first ```mermaid ... ``` block found in the input.
 *  - The block contents are returned verbatim, minus the fence delimiters.
 *  - `type` is the first non-empty line of the block (leading blanks skipped),
 *    trimmed of trailing whitespace.
 *  - Wrong-language fences (e.g. ```js) do not match.
 *  - Returns null when no mermaid-fenced block exists.
 */

// The fence opener allows a trailing newline after `mermaid`. The body is
// captured non-greedily so the FIRST closing ``` wins (multi-block input).
const FENCE_RE = /```mermaid[ \t]*\r?\n([\s\S]*?)```/;

export function parseFencedMermaid(
  text: string,
): { mermaid: string; type: string } | null {
  const match = FENCE_RE.exec(text);
  if (match === null) return null;
  // Strip a single trailing newline before the closing fence if present.
  const body = match[1].replace(/\r?\n$/, '');
  // Derive type from first non-empty line.
  const lines = body.split(/\r?\n/);
  let type = '';
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.length > 0) {
      // The type token is the first whitespace-delimited word on that line
      // (handles `flowchart TD`, `sequenceDiagram`, `stateDiagram-v2`, etc.).
      type = trimmed.split(/\s+/)[0];
      break;
    }
  }
  return { mermaid: body, type };
}
