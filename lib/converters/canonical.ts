/**
 * `canonicalize(mermaid)` — canonical-form for Mermaid round-trip
 * comparison (design §A6).
 *
 * Steps:
 *  1. Strip leading/trailing whitespace from each line.
 *  2. Drop comment lines (`%%` prefix) and empty lines.
 *  3. Replace every node identifier with `A, B, C, …` in first-occurrence
 *     order. Identifiers are extracted from edges and standalone shape
 *     definitions; reserved tokens (`flowchart`, `graph`, `subgraph`,
 *     `end`, `classDef`, direction tokens, `class`) are preserved.
 *  4. For `classDef` lines: sort by their stringified content. For
 *     `subgraph` blocks: sort member lines (everything between `subgraph
 *     X` and `end`) by string order.
 *  5. Join with `\n`.
 *
 * Implementation is intentionally conservative — for any construct we
 * don't recognise (e.g. `style` lines, `linkStyle`, `click`) we preserve
 * the original line text after id-remapping. The goal is byte-equal
 * canonical forms when two Mermaid texts are graph-isomorphic, not a
 * universal Mermaid normalizer.
 */

// Reserved tokens that may appear as the first word on a line and must
// NEVER be remapped to A/B/C/...
const RESERVED = new Set<string>([
  'flowchart',
  'graph',
  'subgraph',
  'end',
  'classDef',
  'class',
  'style',
  'linkStyle',
  'click',
  'direction',
]);

// Direction tokens that may follow `flowchart` / `graph`.
const DIRECTIONS = new Set<string>(['TD', 'TB', 'BT', 'LR', 'RL']);

/** Yields the next id in the A, B, C, ... AA, AB, ... sequence. */
function nthIdentifier(n: number): string {
  let s = '';
  let k = n;
  do {
    s = String.fromCharCode(65 + (k % 26)) + s;
    k = Math.floor(k / 26) - 1;
  } while (k >= 0);
  return s;
}

/**
 * Identifier-extraction regex tuned to the flowchart subset documented in
 * design §A5: a token at start-of-line or following an arrow, optionally
 * followed by a shape decorator. We extract the bare identifier (before
 * any `[`/`(`/`{`).
 */
const ID_RE = /\b([A-Za-z_][A-Za-z0-9_]*)\b/g;

/**
 * Set of "first word" tokens that introduce a non-edge/non-shape line.
 * When we see one of these as the FIRST word we don't try to remap
 * identifiers in that line's body (except in a few specific cases like
 * `subgraph X` where `X` may be a member id — we leave subgraph names
 * untouched because they are not addressable as edge endpoints in the
 * subset we support).
 */
function isHeaderLine(line: string): boolean {
  const first = line.split(/\s+/)[0];
  return first === 'flowchart' || first === 'graph';
}

function isClassDefLine(line: string): boolean {
  return line.startsWith('classDef ');
}

function isSubgraphStart(line: string): boolean {
  return line.startsWith('subgraph ');
}

function isSubgraphEnd(line: string): boolean {
  return line === 'end';
}

/**
 * Walk `lines` and collect node identifiers in first-occurrence order.
 * An "identifier" here is any bare token that is not a reserved word
 * and not a direction token. For flowchart, ids appear in edges
 * (`A --> B`), standalone shapes (`A[Box]`), and class/style assignments.
 *
 * The header line (`flowchart TD`) is skipped entirely because its
 * direction token must not be remapped.
 */
function collectIdentifiers(lines: string[]): Map<string, string> {
  const order: string[] = [];
  const seen = new Set<string>();
  for (const line of lines) {
    if (isHeaderLine(line)) continue;
    if (isClassDefLine(line)) continue;
    // Strip shape brackets to expose bare identifiers. We process the
    // pre-bracket part for ids and ignore label text inside brackets.
    const stripped = line.replace(/\[[^\]]*\]/g, ' ')
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\{[^}]*\}/g, ' ')
      .replace(/"[^"]*"/g, ' ');
    const matches = stripped.matchAll(ID_RE);
    for (const m of matches) {
      const tok = m[1];
      if (RESERVED.has(tok)) continue;
      if (DIRECTIONS.has(tok)) continue;
      // Edge-style tokens like `o`/`x` would collide here but for the
      // documented subset we never emit those alone. Skip pure
      // arrowhead style words just in case.
      if (seen.has(tok)) continue;
      seen.add(tok);
      order.push(tok);
    }
  }
  const mapping = new Map<string, string>();
  order.forEach((tok, i) => {
    mapping.set(tok, nthIdentifier(i));
  });
  return mapping;
}

/**
 * Apply the identifier mapping to a line. Replaces only bare-identifier
 * occurrences (outside of `"..."`, `[...]`, `(...)`, `{...}` label
 * regions). Inside label regions the original text is preserved.
 */
function applyMapping(line: string, mapping: Map<string, string>): string {
  // Walk char by char, toggling "inside label" state.
  let out = '';
  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    // Bracketed label region: copy verbatim until the matching close.
    if (ch === '[' || ch === '(' || ch === '{' || ch === '"') {
      const close = ch === '[' ? ']' : ch === '(' ? ')' : ch === '{' ? '}' : '"';
      out += ch;
      i++;
      while (i < line.length && line[i] !== close) {
        out += line[i];
        i++;
      }
      if (i < line.length) {
        out += line[i];
        i++;
      }
      continue;
    }
    // Identifier: greedily consume [A-Za-z_][A-Za-z0-9_]*.
    if (/[A-Za-z_]/.test(ch)) {
      let j = i;
      while (j < line.length && /[A-Za-z0-9_]/.test(line[j])) j++;
      const tok = line.slice(i, j);
      if (mapping.has(tok)) {
        out += mapping.get(tok);
      } else {
        out += tok;
      }
      i = j;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

/**
 * Sort `classDef` lines as a contiguous run wherever they appear, and
 * sort subgraph members as a contiguous run between `subgraph X` and
 * `end`. Other lines are left in place.
 */
function applyOrderingNormalization(lines: string[]): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (isClassDefLine(line)) {
      // Collect run of consecutive classDef lines and sort.
      const run: string[] = [];
      while (i < lines.length && isClassDefLine(lines[i])) {
        run.push(lines[i]);
        i++;
      }
      run.sort();
      out.push(...run);
      continue;
    }
    if (isSubgraphStart(line)) {
      out.push(line);
      i++;
      const members: string[] = [];
      while (i < lines.length && !isSubgraphEnd(lines[i])) {
        members.push(lines[i]);
        i++;
      }
      members.sort();
      out.push(...members);
      if (i < lines.length && isSubgraphEnd(lines[i])) {
        out.push(lines[i]);
        i++;
      }
      continue;
    }
    out.push(line);
    i++;
  }
  return out;
}

/**
 * Normalize chained edges (`A --> B --> C`) into single-edge lines
 * (`A --> B` then `B --> C`) so round-trip comparison treats chained
 * and split forms as equivalent. Chains may carry edge labels and
 * various arrow styles — we use a simple regex split.
 */
function splitChainedEdges(line: string): string[] {
  // Quick check: lines with no arrow are pass-through.
  if (!/[-=.]>/.test(line)) return [line];
  // Strategy: greedily split on arrow tokens, keeping the arrows so we
  // can re-emit them. Recognised arrows: `-->`, `-.->`, `==>`, and the
  // labelled `-- text -->` / `== text ==>` / `-. text .->` variants.
  // We delimit edges by finding arrow positions in order.
  const arrowRe = /\s*(?:--\s+(?:"[^"]*"|[^"\s][^-]*?)\s+-->|==\s+(?:"[^"]*"|[^"\s][^=]*?)\s+==>|==>|-\.->|-->)\s*/g;
  const parts: string[] = [];
  const arrows: string[] = [];
  let lastEnd = 0;
  for (const m of line.matchAll(arrowRe)) {
    parts.push(line.slice(lastEnd, m.index).trim());
    arrows.push(m[0].trim());
    lastEnd = m.index + m[0].length;
  }
  parts.push(line.slice(lastEnd).trim());
  if (arrows.length === 0) return [line];
  const out: string[] = [];
  for (let i = 0; i < arrows.length; i++) {
    out.push(`${parts[i]} ${arrows[i]} ${parts[i + 1]}`);
  }
  return out;
}

export function canonicalize(mermaid: string): string {
  // Step 1: split + per-line trim.
  let lines = mermaid.split(/\r?\n/).map((l) => l.trim());

  // Step 2: drop empty + comment lines.
  lines = lines.filter((l) => l.length > 0 && !l.startsWith('%%'));

  // Step 2b: split chained-edge lines into single-edge lines so chain
  // and split forms canonicalize identically.
  lines = lines.flatMap((l) => splitChainedEdges(l));

  // Steps 4+5: sort classDef runs and subgraph member runs FIRST. We
  // sort before identifier remapping so that two graph-isomorphic
  // inputs with reordered (but otherwise identical) members produce
  // the same identifier first-occurrence order in step 3 below.
  lines = applyOrderingNormalization(lines);

  // Step 3: identifier remapping by first occurrence (now stable because
  // structural ordering is canonical).
  const mapping = collectIdentifiers(lines);
  lines = lines.map((l) => applyMapping(l, mapping));

  // Re-sort: identifier remap may have changed the sort key inside
  // subgraphs (e.g. original B became A after remap). Run a second
  // ordering pass so the final output is sorted by the remapped ids.
  lines = applyOrderingNormalization(lines);

  // Step 6: join.
  return lines.join('\n');
}
