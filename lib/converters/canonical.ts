/**
 * `canonicalize(mermaid)` — canonical-form for Mermaid round-trip
 * comparison (design §A6).
 *
 * Steps:
 *  1. Strip leading/trailing whitespace from each line.
 *  2. Drop comment lines (`%%` prefix) and empty lines.
 *  2b. Normalise edge syntax: in-arrow labelled forms
 *      (`A -- text --> B`, `A == text ==> B`, `A -. text .-> B`)
 *      are converted to the pipe-label form
 *      (`A -->|text| B`, `A ==>|text| B`, `A -.->|text| B`). The
 *      pipe form is the canonical labelled edge syntax — it
 *      round-trips uniformly across solid/dashed/thick/noarrow
 *      because the d2m emitter produces it for every label.
 *  2c. Split chained edges (`A --> B --> C`) into single-pair lines.
 *  3. Sort `classDef` blocks and `subgraph` member runs (steps 4+5
 *     applied BEFORE step 5 below so identifier first-occurrence
 *     order is canonical).
 *  4. Replace every node identifier with a stable id derived from
 *     the alphabetical order of FIRST occurrence (`A, B, C, …`).
 *  5. Re-sort classDef/subgraph runs (the post-remap pass; sort
 *     keys depend on remapped ids).
 *  6. Join with `\n`.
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

function isHeaderLine(line: string): boolean {
  const first = line.split(/\s+/)[0];
  return first === 'flowchart' || first === 'graph';
}

function isClassDefLine(line: string): boolean {
  return line.startsWith('classDef ');
}

function isClassLine(line: string): boolean {
  return line.startsWith('class ');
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
 * (`A --> B`), standalone shapes (`A[Box]`), and class assignments.
 *
 * The header line (`flowchart TD`) is skipped entirely because its
 * direction token must not be remapped. classDef lines are skipped
 * because the second token is a preset name (not a node identifier)
 * and the rest is CSS, never node ids.
 *
 * Label-region stripping: we strip the contents of `[...]`, `(...)`,
 * `{...}`, `"..."`, `|...|`, AND the asymmetric `>...]` and cylinder
 * `[(...)]` forms so words inside labels are not mistaken for node
 * ids. The order of strips matters — longest/most-specific forms
 * first.
 */
function collectIdentifiers(lines: string[]): Map<string, string> {
  const order: string[] = [];
  const seen = new Set<string>();
  for (const line of lines) {
    if (isHeaderLine(line)) continue;
    if (isClassDefLine(line)) continue;
    // Strip shape brackets to expose bare identifiers. We process the
    // pre-bracket part for ids and ignore label text inside brackets.
    // Order: longest/most-specific bracketing first so inner brackets
    // don't get mis-matched.
    const stripped = line
      // `[(cylinder)]` — strip the entire `[(...)]` block as a unit so
      // the inner `(...)` isn't treated as a round-shape decorator
      // (which would otherwise leave `)]` lingering).
      .replace(/\[\([^)]*\)\]/g, ' ')
      // `{{hexagon}}` — same reason: prefer the longer pair.
      .replace(/\{\{[^}]*\}\}/g, ' ')
      // `[/parallelogram/]`
      .replace(/\[\/[^/]*\/\]/g, ' ')
      // `((circle))`
      .replace(/\(\([^)]*\)\)/g, ' ')
      // `[rect]`
      .replace(/\[[^\]]*\]/g, ' ')
      // `(round)`
      .replace(/\([^)]*\)/g, ' ')
      // `{diamond}`
      .replace(/\{[^}]*\}/g, ' ')
      // `"quoted label"`
      .replace(/"[^"]*"/g, ' ')
      // `|pipe label|` (edge-label alt syntax)
      .replace(/\|[^|]*\|/g, ' ')
      // `>asymmetric]` — open-rectangle shape. We strip from `>` to
      // the matching `]`. This must run AFTER `[...]` so we don't
      // accidentally swallow the `>` of `==>`/`-->` etc. — but those
      // arrows always have `-` or `=` before the `>`. Use a regex
      // that requires the `>` to NOT be preceded by `-` or `=`.
      .replace(/(?<![-=])>[^\]]*\]/g, ' ');
    const matches = stripped.matchAll(ID_RE);
    for (const m of matches) {
      const tok = m[1];
      if (RESERVED.has(tok)) continue;
      if (DIRECTIONS.has(tok)) continue;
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
 * occurrences (outside of `"..."`, `[...]`, `(...)`, `{...}`, `|...|`
 * label regions and outside of the `>...]` asymmetric-shape decorator).
 * Inside label regions the original text is preserved.
 */
function applyMapping(line: string, mapping: Map<string, string>): string {
  // class lines: `class A,B,C name` — remap the comma list, preserve name.
  if (isClassLine(line)) {
    const rest = line.slice('class '.length);
    // Split off the trailing preset name (last whitespace-separated token).
    const m = /^([A-Za-z_][A-Za-z0-9_,\s]*?)\s+([A-Za-z_][A-Za-z0-9_]*)\s*$/.exec(rest);
    if (m) {
      const ids = m[1].split(',').map((s) => s.trim()).filter((s) => s.length > 0);
      const name = m[2];
      const mapped = ids.map((id) => mapping.get(id) ?? id);
      return `class ${mapped.join(',')} ${name}`;
    }
    return line;
  }

  // Walk char by char, toggling "inside label" state.
  let out = '';
  let i = 0;
  while (i < line.length) {
    const ch = line[i];
    // Asymmetric shape decorator `>label]`: detect `>` NOT preceded by
    // `-` or `=` (i.e. not part of an arrow `-->`/`==>`).
    if (ch === '>' && i > 0 && line[i - 1] !== '-' && line[i - 1] !== '=' && line.indexOf(']', i + 1) !== -1) {
      const close = line.indexOf(']', i + 1);
      out += line.slice(i, close + 1);
      i = close + 1;
      continue;
    }
    // Bracketed label region: copy verbatim until the matching close.
    if (ch === '[' || ch === '(' || ch === '{' || ch === '"' || ch === '|') {
      const close = ch === '[' ? ']' : ch === '(' ? ')' : ch === '{' ? '}' : ch === '"' ? '"' : '|';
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
 * Normalise labelled-arrow syntax to the pipe-after form so the two
 * Mermaid surface syntaxes canonicalize identically:
 *
 *   `A -- "hello" --> B`     →  `A -->|hello| B`
 *   `A -- hello world --> B` →  `A -->|hello world| B`
 *   `A == "hi" ==> B`        →  `A ==>|hi| B`
 *   `A == hi ==> B`          →  `A ==>|hi| B`
 *   `A -. dot .-> B`         →  `A -.->|dot| B`
 *
 * Quoted forms have their surrounding `"` stripped; unquoted forms
 * are taken verbatim with surrounding whitespace collapsed.
 */
function normaliseLabelledArrows(line: string): string {
  // Solid in-arrow: `-- "text" -->` / `-- text -->`.
  line = line.replace(/--\s+"([^"]*)"\s+-->/g, (_full, label: string) => `-->|${label}|`);
  line = line.replace(/--\s+([^"\s][^-]*?)\s+-->/g, (_full, label: string) => `-->|${label.trim()}|`);
  // Thick: `== "text" ==>` / `== text ==>`.
  line = line.replace(/==\s+"([^"]*)"\s+==>/g, (_full, label: string) => `==>|${label}|`);
  line = line.replace(/==\s+([^"\s][^=]*?)\s+==>/g, (_full, label: string) => `==>|${label.trim()}|`);
  // Dashed in-arrow: `-. "text" .->` / `-. text .->`.
  line = line.replace(/-\.\s+"([^"]*)"\s+\.->/g, (_full, label: string) => `-.->|${label}|`);
  line = line.replace(/-\.\s+([^"\s][^.]*?)\s+\.->/g, (_full, label: string) => `-.->|${label.trim()}|`);
  return line;
}

/**
 * Normalize chained edges (`A --> B --> C`) into single-edge lines
 * (`A --> B` then `B --> C`) so round-trip comparison treats chained
 * and split forms as equivalent. Chains may carry edge labels and
 * various arrow styles — we use a simple regex split.
 *
 * This runs AFTER `normaliseLabelledArrows`, so all in-arrow labelled
 * forms have already been rewritten to the pipe-after form. The arrow
 * regex therefore only needs to recognise the bare arrows plus an
 * optional trailing `|label|` clause.
 */
function splitChainedEdges(line: string): string[] {
  // Quick check: lines with no arrow are pass-through. We accept any
  // edge style — `-->`, `==>`, `-.->`, `---`.
  if (!/(?:[-=.]->|---)/.test(line)) return [line];
  // Recognise: `-->`, `==>`, `-.->`, `---`, each optionally followed by
  // a pipe-label clause `|...|`. Order matters: longer/more-specific
  // arrows first, and `---` must come AFTER `-->` (since `-->` is a
  // longer match starting with `--`).
  const arrowRe = /\s*(?:-->|==>|-\.->|---)(?:\s*\|[^|]*\|)?\s*/g;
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

  // Diagram-type dispatch: the first non-blank line declares the
  // Mermaid type. sequenceDiagram has its own canonical-form rules
  // (message ordering is semantic and MUST NOT be reordered);
  // classDiagram has its own rules (class declarations are unordered,
  // members within a class are unordered, relations preserve source
  // order); other types use the flowchart-style canonical pipeline.
  if (lines.length > 0 && lines[0] === 'sequenceDiagram') {
    return canonicalizeSequenceDiagram(lines);
  }
  if (lines.length > 0 && lines[0] === 'classDiagram') {
    return canonicalizeClassDiagram(lines);
  }

  // Step 2b: rewrite in-arrow labelled edges to the pipe-after form so
  // every labelled edge has the same surface syntax.
  lines = lines.map((l) => normaliseLabelledArrows(l));

  // Step 2c: split chained-edge lines into single-edge lines so chain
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

// ─── sequenceDiagram canonical branch ───────────────────────────────────────

/**
 * sequenceDiagram canonical form. Differs from flowchart in two
 * important ways:
 *  - Message ordering is SEMANTIC and must be preserved verbatim.
 *  - Participant declarations may be reordered without changing the
 *    diagram's meaning; we sort the contiguous run of
 *    `participant`/`actor` lines at the top so two diagrams that
 *    declare the same participants in any order canonicalize equal.
 *
 * Additional normalizations:
 *  - `activate X` / `deactivate X` lines are dropped (m2d records
 *    these on the `notes[]` channel only; round-trip must not be
 *    sensitive to their presence).
 *  - Identifiers are NOT remapped — sequenceDiagram identifiers are
 *    typically short and meaningful (`User`, `System`), and d2m
 *    preserves them verbatim via `data-tw-id`, so first-occurrence
 *    remapping would only obfuscate diffs without buying equivalence
 *    that isn't already there.
 *  - Whitespace around `:` and arrows on message lines is normalised
 *    so `A->>B: hi` and `A ->> B : hi` canonicalize equal.
 *  - Empty `else` line is normalised to `else` (no trailing space).
 */
function canonicalizeSequenceDiagram(lines: string[]): string {
  // Drop activate/deactivate lines — these are non-structural for v1.
  let work = lines.filter(
    (l) => !l.startsWith('activate ') && !l.startsWith('deactivate '),
  );

  // Normalise message-line whitespace: collapse spaces around the arrow
  // and around the trailing `:` so surface-syntax differences don't
  // perturb the canonical form.
  work = work.map((l) => normaliseSequenceMessageLine(l));

  // Sort the contiguous run of participant/actor declarations that
  // appears immediately after the `sequenceDiagram` header. Stop
  // sorting at the first non-declaration line — declarations
  // interleaved with messages are rare and keeping their position is
  // safer than re-sorting them.
  if (work[0] === 'sequenceDiagram') {
    let i = 1;
    const declStart = i;
    while (
      i < work.length &&
      (work[i].startsWith('participant ') || work[i].startsWith('actor '))
    ) {
      i++;
    }
    const decls = work.slice(declStart, i);
    decls.sort();
    work = [work[0], ...decls, ...work.slice(i)];
  }

  return work.join('\n');
}

/**
 * Normalise whitespace on sequenceDiagram message lines:
 *   `A ->> B : hi`     →  `A->>B: hi`
 *   `A  -->>  B:hi`    →  `A-->>B: hi`
 *   `A->>B :  hello `  →  `A->>B: hello`
 *
 * Non-message lines (participant declarations, notes, block-open
 * keywords, `end`, etc.) are returned unchanged after trimming.
 */
function normaliseSequenceMessageLine(line: string): string {
  // Recognise the four supported arrows. Longest-first to avoid
  // `->>` matching as `->` + `>`.
  const re =
    /^([A-Za-z_][A-Za-z0-9_]*)\s*(-->>|->>|-->|->)\s*([A-Za-z_][A-Za-z0-9_]*)\s*(?::\s*(.*))?$/;
  const m = re.exec(line);
  if (!m) return line;
  const [, src, arrow, tgt, rawLabel] = m;
  const label = (rawLabel ?? '').trim();
  return label.length > 0 ? `${src}${arrow}${tgt}: ${label}` : `${src}${arrow}${tgt}`;
}

// ─── classDiagram canonical branch ──────────────────────────────────────────

/**
 * classDiagram canonical form. Goals:
 *  - Sort class declarations alphabetically (post-remap) — Mermaid
 *    classes can be declared in any order without changing meaning.
 *  - Sort member lines inside each class — Mermaid does not impose
 *    member ordering.
 *  - Preserve relation lines in source order — they're directional
 *    facts and sorting them would obscure user intent, even though
 *    reordering them does not change diagram meaning.
 *  - Remap class identifiers A, B, C, ... by first-occurrence order
 *    (after sorting class declarations) so graph-isomorphic diagrams
 *    with different class names canonicalize equal.
 *
 * The implementation tokenises lines into class blocks and relation
 * lines, then runs the pipeline (sort → remap → sort) analogous to the
 * flowchart pass. Members inside a class block are trimmed and sorted
 * verbatim; their bodies are not re-parsed (so a stray `+` vs ` +`
 * member tokens collapse via the per-line trim from step 1).
 */
interface ClassBlock {
  /** Raw class identifier as written, including any `~T~`. */
  id: string;
  /** Stereotype string without `<<>>`, or null. */
  stereotype: string | null;
  /** Trimmed member lines. */
  members: string[];
}

const CLASS_DECL_RE = /^class\s+([A-Za-z_][A-Za-z0-9_]*(?:~[^~]+~)?)\s*(?:\{(.*)\})?\s*$/;
const CLASS_DECL_OPEN_RE = /^class\s+([A-Za-z_][A-Za-z0-9_]*(?:~[^~]+~)?)\s*\{\s*$/;
const RELATION_RE =
  /^([A-Za-z_][A-Za-z0-9_]*(?:~[^~]+~)?)\s*(<\|--|\*--|o--|-->)\s*([A-Za-z_][A-Za-z0-9_]*(?:~[^~]+~)?)\s*(?::\s*(.*))?$/;

function parseClassBlocksAndRelations(
  lines: string[],
): { blocks: ClassBlock[]; relations: string[] } {
  const blocks: ClassBlock[] = [];
  const blockById = new Map<string, ClassBlock>();
  const relations: string[] = [];

  function getOrCreateBlock(id: string): ClassBlock {
    const existing = blockById.get(id);
    if (existing) return existing;
    const b: ClassBlock = { id, stereotype: null, members: [] };
    blockById.set(id, b);
    blocks.push(b);
    return b;
  }

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    i++;
    if (line === 'classDiagram') continue;

    // Class declaration — single-line with optional inline body.
    const decl = CLASS_DECL_RE.exec(line);
    if (decl) {
      const id = decl[1];
      const inline = decl[2] ?? '';
      const block = getOrCreateBlock(id);
      const parts = inline
        .split(';')
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      for (const p of parts) {
        const st = /^<<\s*([^<>]+?)\s*>>$/.exec(p);
        if (st) {
          block.stereotype = st[1].trim();
        } else {
          block.members.push(p);
        }
      }
      continue;
    }

    // Class block open `class Foo {` — consume members until `}`.
    const open = CLASS_DECL_OPEN_RE.exec(line);
    if (open) {
      const block = getOrCreateBlock(open[1]);
      while (i < lines.length && lines[i] !== '}') {
        const inner = lines[i];
        i++;
        const st = /^<<\s*([^<>]+?)\s*>>$/.exec(inner);
        if (st) {
          block.stereotype = st[1].trim();
        } else {
          block.members.push(inner);
        }
      }
      if (i < lines.length && lines[i] === '}') i++;
      continue;
    }

    // Relation.
    const rel = RELATION_RE.exec(line);
    if (rel) {
      const [, left, arrow, right] = rel;
      // Auto-declare endpoints as bare classes so they participate in
      // identifier remapping below.
      getOrCreateBlock(left);
      getOrCreateBlock(right);
      relations.push(`${left} ${arrow} ${right}`);
      continue;
    }

    // Other lines (style, click, etc.) preserved verbatim in their own
    // synthetic block list — keep them at the end so they don't disturb
    // class/member ordering.
    relations.push(line);
  }

  return { blocks, relations };
}

/**
 * Build an identifier remap (Mermaid id → `A`, `B`, ...). Order is the
 * alphabetical sort of the original ids so two graph-isomorphic
 * classDiagrams (modulo class names) canonicalize identically.
 */
function buildClassIdMap(blocks: ClassBlock[]): Map<string, string> {
  const ids = blocks.map((b) => b.id).slice();
  ids.sort();
  const map = new Map<string, string>();
  ids.forEach((id, i) => map.set(id, nthIdentifier(i)));
  return map;
}

/** Apply id remap to a member line. We only remap bare identifier tokens
 * that match a class id verbatim. Generics like `add(item: T)` remain
 * untouched because `T` is not a registered class. */
function remapMemberLine(line: string, map: Map<string, string>): string {
  return line.replace(/\b([A-Za-z_][A-Za-z0-9_]*)\b/g, (tok) => map.get(tok) ?? tok);
}

/** Apply id remap to a relation line. */
function remapRelationLine(line: string, map: Map<string, string>): string {
  const rel = RELATION_RE.exec(line);
  if (!rel) return line;
  const [, left, arrow, right] = rel;
  const l = map.get(left) ?? left;
  const r = map.get(right) ?? right;
  return `${l} ${arrow} ${r}`;
}

function canonicalizeClassDiagram(lines: string[]): string {
  const { blocks, relations } = parseClassBlocksAndRelations(lines);

  // Sort members inside each class (pre-remap; member sort is by raw
  // text and is independent of class id remapping).
  for (const b of blocks) {
    b.members = [...b.members].map((m) => m.trim()).sort();
  }

  // Remap class identifiers (alphabetical by original id).
  const idMap = buildClassIdMap(blocks);

  // Apply remap.
  const remappedBlocks: ClassBlock[] = blocks.map((b) => ({
    id: idMap.get(b.id) ?? b.id,
    stereotype: b.stereotype,
    members: b.members.map((m) => remapMemberLine(m, idMap)),
  }));
  const remappedRelations = relations.map((r) => remapRelationLine(r, idMap));

  // Sort class blocks by their (remapped) id so structurally-identical
  // diagrams converge regardless of source order.
  remappedBlocks.sort((a, b) => a.id.localeCompare(b.id));

  // Emit canonical text.
  const out: string[] = ['classDiagram'];
  for (const b of remappedBlocks) {
    if (b.stereotype === null && b.members.length === 0) {
      out.push(`class ${b.id}`);
      continue;
    }
    out.push(`class ${b.id} {`);
    if (b.stereotype !== null) out.push(`<<${b.stereotype}>>`);
    for (const m of b.members) out.push(m);
    out.push('}');
  }
  for (const r of remappedRelations) out.push(r);

  return out.join('\n');
}
