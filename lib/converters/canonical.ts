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
  // mindmap dispatch must run BEFORE the per-line trim because the
  // mindmap canonical-form parser needs each line's leading-whitespace
  // indent. We peek at the first non-blank line, and if it's
  // `mindmap` we hand the raw lines (sans CRLF normalisation) to the
  // mindmap-specific branch.
  const rawLines = mermaid.split(/\r?\n/);
  for (const l of rawLines) {
    const t = l.trim();
    if (t.length === 0 || t.startsWith('%%')) continue;
    if (t === 'mindmap') return canonicalizeMindmap(rawLines);
    break;
  }

  // Step 1: split + per-line trim.
  let lines = mermaid.split(/\r?\n/).map((l) => l.trim());

  // Step 2: drop empty + comment lines.
  lines = lines.filter((l) => l.length > 0 && !l.startsWith('%%'));

  // Diagram-type dispatch: the first non-blank line declares the
  // Mermaid type. sequenceDiagram has its own canonical-form rules
  // (message ordering is semantic and MUST NOT be reordered);
  // classDiagram has its own rules (class declarations are unordered,
  // members within a class are unordered, relations preserve source
  // order); stateDiagram/stateDiagram-v2 normalize v1 → v2 and treat
  // transitions as direction-preserving; other types use the
  // flowchart-style canonical pipeline.
  if (lines.length > 0 && lines[0] === 'sequenceDiagram') {
    return canonicalizeSequenceDiagram(lines);
  }
  if (lines.length > 0 && lines[0] === 'classDiagram') {
    return canonicalizeClassDiagram(lines);
  }
  if (
    lines.length > 0 &&
    (lines[0] === 'stateDiagram' || lines[0] === 'stateDiagram-v2')
  ) {
    return canonicalizeStateDiagram(lines);
  }
  if (lines.length > 0 && lines[0] === 'erDiagram') {
    return canonicalizeErDiagram(lines);
  }
  if (
    lines.length > 0 &&
    (lines[0] === 'C4Context' ||
      lines[0] === 'C4Container' ||
      lines[0] === 'C4Component' ||
      lines[0] === 'C4Dynamic' ||
      lines[0] === 'C4Deployment')
  ) {
    return canonicalizeC4(lines);
  }
  if (lines.length > 0 && lines[0] === 'gitGraph') {
    return canonicalizeGitGraph(lines);
  }
  if (lines.length > 0 && lines[0] === 'block-beta') {
    return canonicalizeBlockBeta(lines);
  }
  if (lines.length > 0 && lines[0] === 'architecture-beta') {
    return canonicalizeArchitectureBeta(lines);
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

// ─── stateDiagram canonical branch ──────────────────────────────────────────

/**
 * stateDiagram / stateDiagram-v2 canonical form. Design §K3 mandates v1
 * → v2 auto-upgrade for canonical equivalence; both first-line tokens
 * normalize to `stateDiagram-v2` so two inputs that differ only on the
 * header token canonicalize identically.
 *
 * Per Phase 12 directive:
 *  - Normalize header `stateDiagram` → `stateDiagram-v2`.
 *  - Preserve transition order (direction is semantically meaningful;
 *    sorting them would obscure user intent).
 *  - For composite-state blocks `state X { ... }`, recursively process
 *    the body — the body is its own scope for identifier remapping but
 *    we use a single global remap since Mermaid state ids are flat
 *    within a diagram (composite blocks share the same id namespace
 *    in practice).
 *  - Apply A,B,C remap by alphabetical-first-occurrence to state
 *    identifiers. `[*]` is special and never remapped.
 *  - Sort `state X <<stereotype>>` declarations at the top (after
 *    remap) — they're unordered annotations.
 *  - Drop comments and blanks; trim whitespace (already done by the
 *    caller).
 *
 * Implementation: tokenize lines into nested scopes, remap state ids,
 * sort stereotype declarations, then emit. Composite-state bodies are
 * preserved in source order inside their block; transitions across
 * scopes appear in source order at their respective levels.
 */

interface StateScope {
  /** Stereotype declarations seen at this scope (sortable). */
  stereotypes: Array<{ id: string; stereo: 'choice' | 'fork' | 'join' }>;
  /** Body items in source order (transition, bare-state, or nested composite). */
  body: StateScopeItem[];
}

type StateScopeItem =
  | { kind: 'transition'; src: string; tgt: string; label: string }
  | { kind: 'bareState'; id: string }
  | { kind: 'composite'; id: string; scope: StateScope };

const STATE_HEADER_RE = /^stateDiagram(?:-v2)?$/;
const STATE_STEREO_DECL_RE =
  /^state\s+([A-Za-z_][A-Za-z0-9_]*)\s+<<\s*(choice|fork|join)\s*>>\s*$/;
const STATE_COMPOSITE_OPEN_RE = /^state\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{\s*$/;
const STATE_BARE_DECL_RE = /^state\s+([A-Za-z_][A-Za-z0-9_]*)\s*$/;
const STATE_ENDPOINT = `(?:[A-Za-z_][A-Za-z0-9_]*|\\[\\*\\])`;
const STATE_TRANSITION_RE = new RegExp(
  `^(${STATE_ENDPOINT})\\s*-->\\s*(${STATE_ENDPOINT})\\s*(?::\\s*(.*))?$`,
);

function parseStateScope(
  lines: string[],
  startIdx: number,
  isTopLevel: boolean,
): { scope: StateScope; nextIdx: number } {
  const scope: StateScope = { stereotypes: [], body: [] };
  let i = startIdx;
  while (i < lines.length) {
    const line = lines[i];
    i++;
    if (isTopLevel && STATE_HEADER_RE.test(line)) continue;
    if (line === '}') return { scope, nextIdx: i };

    const stereo = STATE_STEREO_DECL_RE.exec(line);
    if (stereo) {
      scope.stereotypes.push({ id: stereo[1], stereo: stereo[2] as 'choice' | 'fork' | 'join' });
      continue;
    }
    const open = STATE_COMPOSITE_OPEN_RE.exec(line);
    if (open) {
      const sub = parseStateScope(lines, i, false);
      i = sub.nextIdx;
      scope.body.push({ kind: 'composite', id: open[1], scope: sub.scope });
      continue;
    }
    const bare = STATE_BARE_DECL_RE.exec(line);
    if (bare) {
      scope.body.push({ kind: 'bareState', id: bare[1] });
      continue;
    }
    const tr = STATE_TRANSITION_RE.exec(line);
    if (tr) {
      scope.body.push({
        kind: 'transition',
        src: tr[1],
        tgt: tr[2],
        label: (tr[3] ?? '').trim(),
      });
      continue;
    }
    // Unrecognised — drop silently for canonical purposes.
  }
  return { scope, nextIdx: i };
}

/**
 * Walk the parsed scope tree and collect every distinct state id in
 * alphabetical first-occurrence order. `[*]` is never collected.
 */
function collectStateIds(scope: StateScope, out: Set<string>): void {
  for (const s of scope.stereotypes) {
    if (s.id !== '[*]') out.add(s.id);
  }
  for (const item of scope.body) {
    if (item.kind === 'bareState') {
      if (item.id !== '[*]') out.add(item.id);
    } else if (item.kind === 'transition') {
      if (item.src !== '[*]') out.add(item.src);
      if (item.tgt !== '[*]') out.add(item.tgt);
    } else {
      if (item.id !== '[*]') out.add(item.id);
      collectStateIds(item.scope, out);
    }
  }
}

function buildStateIdMap(scope: StateScope): Map<string, string> {
  const ids = new Set<string>();
  collectStateIds(scope, ids);
  const sorted = [...ids].sort();
  const map = new Map<string, string>();
  sorted.forEach((id, i) => map.set(id, nthIdentifier(i)));
  return map;
}

function remapStateId(id: string, map: Map<string, string>): string {
  if (id === '[*]') return id;
  return map.get(id) ?? id;
}

function emitStateScope(scope: StateScope, map: Map<string, string>, out: string[]): void {
  // Sort stereotype decls by remapped id so unordered annotations
  // canonicalize equal regardless of source order.
  const stereos = scope.stereotypes
    .map((s) => ({ id: remapStateId(s.id, map), stereo: s.stereo }))
    .sort((a, b) => a.id.localeCompare(b.id));
  for (const s of stereos) {
    out.push(`state ${s.id} <<${s.stereo}>>`);
  }
  // Group body items: composite blocks come first (sorted by id),
  // then bare-state declarations (sorted), then transitions in source
  // order. Composite blocks and transitions describe different parts
  // of the graph; their relative interleaving is not semantically
  // meaningful, but the ordering WITHIN transitions IS (direction is
  // a fact about each transition, and re-ordering them obscures user
  // intent). Sorting composites/bare-states to the top removes a
  // round-trip surface-syntax difference: drawio emits all vertices
  // before all edges, so the inverse never reproduces interleaved
  // source forms.
  const composites = scope.body.filter(
    (b): b is Extract<StateScopeItem, { kind: 'composite' }> => b.kind === 'composite',
  );
  composites.sort((a, b) =>
    remapStateId(a.id, map).localeCompare(remapStateId(b.id, map)),
  );
  for (const c of composites) {
    out.push(`state ${remapStateId(c.id, map)} {`);
    emitStateScope(c.scope, map, out);
    out.push('}');
  }
  const bareStates = scope.body.filter(
    (b): b is Extract<StateScopeItem, { kind: 'bareState' }> => b.kind === 'bareState',
  );
  bareStates.sort((a, b) =>
    remapStateId(a.id, map).localeCompare(remapStateId(b.id, map)),
  );
  for (const s of bareStates) {
    out.push(`state ${remapStateId(s.id, map)}`);
  }
  const transitions = scope.body.filter(
    (b): b is Extract<StateScopeItem, { kind: 'transition' }> => b.kind === 'transition',
  );
  for (const t of transitions) {
    const src = remapStateId(t.src, map);
    const tgt = remapStateId(t.tgt, map);
    const head = `${src} --> ${tgt}`;
    out.push(t.label.length > 0 ? `${head}: ${t.label}` : head);
  }
}

function canonicalizeStateDiagram(lines: string[]): string {
  const { scope } = parseStateScope(lines, 0, true);
  const map = buildStateIdMap(scope);
  const out: string[] = ['stateDiagram-v2'];
  emitStateScope(scope, map, out);
  return out.join('\n');
}

// ─── erDiagram canonical branch ─────────────────────────────────────────────

/**
 * erDiagram canonical form (design §K3a erDiagram row, §A6).
 *
 * Goals:
 *  - Sort entity declaration blocks alphabetically by entity name
 *    (post-remap) — Mermaid does not impose ordering on entity decls.
 *  - Sort attribute lines within each entity block — Mermaid does not
 *    impose attribute ordering.
 *  - Preserve relationship lines in source order — each relationship is
 *    a directional fact even though the order of two entity-pair lines
 *    doesn't change diagram semantics; preserving source order keeps
 *    user intent visible.
 *  - Apply identifier remapping to entity names (A, B, C, …) by
 *    alphabetical first-occurrence so graph-isomorphic erDiagrams with
 *    renamed entities canonicalize equal.
 *  - Drop comments and blank lines, trim whitespace (already done by
 *    the caller before dispatch).
 *
 * Implementation: tokenize lines into entity blocks + relationship
 * lines, then run sort → remap → sort. Attribute lines are sorted as
 * raw strings; cardinality tokens are preserved verbatim.
 */

interface ErEntityBlock {
  id: string;
  /** Trimmed attribute lines, each in `<type> <name> [<key>]` form. */
  attributes: string[];
}

interface ErRelationship {
  left: string;
  /** Two-char left cardinality token. */
  leftCard: string;
  /** `--` or `..`. */
  lineMid: string;
  /** Two-char right cardinality token. */
  rightCard: string;
  right: string;
  /** Label after `:`, or empty string. */
  label: string;
}

const ER_HEADER_RE = /^erDiagram\s*$/;
const ER_ENTITY_ID = /[A-Za-z_][A-Za-z0-9_-]*/;
const ER_ENTITY_OPEN_RE = new RegExp(`^(${ER_ENTITY_ID.source})\\s*\\{\\s*$`);
const ER_RELATIONSHIP_RE = new RegExp(
  `^(${ER_ENTITY_ID.source})\\s+(\\|\\||\\|o|}o|}\\|)(--|\\.\\.)(\\|\\||o\\||o\\{|\\|\\{)\\s+(${ER_ENTITY_ID.source})\\s*(?::\\s*(.*))?$`,
);

function parseErLines(lines: string[]): {
  entities: ErEntityBlock[];
  relationships: ErRelationship[];
} {
  const entities: ErEntityBlock[] = [];
  const byId = new Map<string, ErEntityBlock>();
  const relationships: ErRelationship[] = [];

  function getOrCreateEntity(id: string): ErEntityBlock {
    const existing = byId.get(id);
    if (existing) return existing;
    const e: ErEntityBlock = { id, attributes: [] };
    byId.set(id, e);
    entities.push(e);
    return e;
  }

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    i++;
    if (ER_HEADER_RE.test(line)) continue;

    const open = ER_ENTITY_OPEN_RE.exec(line);
    if (open) {
      const ent = getOrCreateEntity(open[1]);
      while (i < lines.length && lines[i] !== '}') {
        const inner = lines[i].trim().replace(/;+\s*$/, '');
        i++;
        if (inner.length === 0) continue;
        ent.attributes.push(inner);
      }
      if (i < lines.length && lines[i] === '}') i++;
      continue;
    }

    const rel = ER_RELATIONSHIP_RE.exec(line);
    if (rel) {
      const [, left, leftCard, lineMid, rightCard, right, rawLabel] = rel;
      // Auto-declare endpoints so they participate in remap.
      getOrCreateEntity(left);
      getOrCreateEntity(right);
      relationships.push({
        left,
        leftCard,
        lineMid,
        rightCard,
        right,
        label: (rawLabel ?? '').trim(),
      });
      continue;
    }
    // Unknown lines: drop silently for canonical purposes.
  }

  return { entities, relationships };
}

/**
 * Build a Mermaid id → A, B, C, ... mapping by alphabetical order of
 * the original entity ids. Matches the classDiagram approach so two
 * graph-isomorphic erDiagrams (modulo entity names) canonicalize
 * identically.
 */
function buildErIdMap(entities: ErEntityBlock[]): Map<string, string> {
  const ids = entities.map((e) => e.id).slice();
  ids.sort();
  const map = new Map<string, string>();
  ids.forEach((id, i) => map.set(id, nthIdentifier(i)));
  return map;
}

function canonicalizeErDiagram(lines: string[]): string {
  const { entities, relationships } = parseErLines(lines);

  // Sort attributes within each entity (pre-remap; attribute lines have
  // no entity-id substrings to remap).
  for (const e of entities) {
    e.attributes = [...e.attributes].map((a) => a.trim()).sort();
  }

  // Remap entity ids.
  const idMap = buildErIdMap(entities);
  const remappedEntities: ErEntityBlock[] = entities.map((e) => ({
    id: idMap.get(e.id) ?? e.id,
    attributes: e.attributes,
  }));
  const remappedRelationships = relationships.map((r) => ({
    left: idMap.get(r.left) ?? r.left,
    leftCard: r.leftCard,
    lineMid: r.lineMid,
    rightCard: r.rightCard,
    right: idMap.get(r.right) ?? r.right,
    label: r.label,
  }));

  // Sort entity blocks by remapped id.
  remappedEntities.sort((a, b) => a.id.localeCompare(b.id));

  const out: string[] = ['erDiagram'];
  for (const e of remappedEntities) {
    if (e.attributes.length === 0) {
      // Bare entity declarations are emitted only when the entity has
      // attributes; otherwise the relationship line implicitly declares
      // the entity. Skip to match d2m output.
      continue;
    }
    out.push(`${e.id} {`);
    for (const a of e.attributes) out.push(a);
    out.push(`}`);
  }
  for (const r of remappedRelationships) {
    const head = `${r.left} ${r.leftCard}${r.lineMid}${r.rightCard} ${r.right}`;
    out.push(r.label.length > 0 ? `${head} : ${r.label}` : head);
  }

  return out.join('\n');
}

// ─── C4 family canonical branch ─────────────────────────────────────────────

/**
 * C4 canonical form (Phase 14; design §3 c4 library, §K3a C4 row, §A6).
 *
 * Goals:
 *  - Preserve the variant first-line token (`C4Context` vs `C4Container`
 *    etc.) — these describe different things and must not be normalised
 *    across variants.
 *  - Sort declarations within a scope (top-level or inside a
 *    boundary/deployment-node block) alphabetically by id — Mermaid does
 *    not impose declaration order, so two diagrams with the same set of
 *    nodes in any order must canonicalize equal.
 *  - Preserve `Rel(...)` order (and `BiRel`, `Rel_Back`, ...) — each
 *    relation is a directional fact.
 *  - Apply identifier remapping (A, B, C, ...) to USER-defined ids only,
 *    NOT to C4 keywords (`Person`, `System`, `Container`, `Rel`,
 *    `System_Boundary`, ...). The remap is alphabetical by first
 *    occurrence so graph-isomorphic diagrams canonicalize equal.
 *  - Drop comment and blank lines (already done by the caller before
 *    dispatch).
 *
 * Implementation: tokenise lines into a scope tree, build an
 * identifier remap, then emit. Within each scope, declarations are
 * sorted by their remapped id; rel lines follow in source order at
 * their scope.
 */

interface C4CDecl {
  /** C4 keyword (`Person`, `System`, `Container`, `System_Boundary`, ...) */
  kw: string;
  /** Original user id (before remap). */
  id: string;
  /** Other positional args, verbatim (with quotes preserved as written). */
  args: string[];
  /** Children — non-empty only for boundary / Deployment_Node blocks. */
  children: C4CItem[];
}

interface C4CRel {
  /** `Rel`, `BiRel`, `Rel_Back`, etc. */
  kw: string;
  args: string[];
}

type C4CItem = { kind: 'decl'; decl: C4CDecl } | { kind: 'rel'; rel: C4CRel };

/** C4 keywords that are NEVER remapped — they're macro names, not ids. */
const C4_KEYWORDS = new Set<string>([
  'Person',
  'Person_Ext',
  'System',
  'System_Ext',
  'SystemDb',
  'Container',
  'ContainerDb',
  'Component',
  'ComponentDb',
  'System_Boundary',
  'Container_Boundary',
  'Deployment_Node',
  'Rel',
  'BiRel',
  'Rel_Back',
  'Rel_Up',
  'Rel_Down',
  'Rel_Left',
  'Rel_Right',
]);

const C4_REL_KEYWORDS = new Set<string>([
  'Rel',
  'BiRel',
  'Rel_Back',
  'Rel_Up',
  'Rel_Down',
  'Rel_Left',
  'Rel_Right',
]);

const C4_BOUNDARY_KEYWORDS = new Set<string>([
  'System_Boundary',
  'Container_Boundary',
  'Deployment_Node',
]);

const C4_CONSTRUCT_RE = /^([A-Za-z_][A-Za-z0-9_]*)\(([^)]*)\)\s*(\{)?\s*$/;

/**
 * Split a comma-separated C4 argument list, preserving quoted strings as
 * written (we do NOT strip surrounding `"` — the canonical form keeps
 * the original quoting so two inputs that differ only in quoting style
 * remain distinguishable).
 */
function splitC4Args(s: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuote = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '"') {
      inQuote = !inQuote;
      cur += ch;
      continue;
    }
    if (ch === ',' && !inQuote) {
      out.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.length > 0 || out.length > 0) out.push(cur.trim());
  return out;
}

interface C4ParsedScope {
  items: C4CItem[];
}

function parseC4Scope(
  lines: string[],
  startIdx: number,
  isTopLevel: boolean,
): { scope: C4ParsedScope; nextIdx: number } {
  const items: C4CItem[] = [];
  let i = startIdx;
  while (i < lines.length) {
    const line = lines[i];
    i++;
    if (isTopLevel && (line === 'C4Context' || line === 'C4Container' || line === 'C4Component' || line === 'C4Dynamic' || line === 'C4Deployment')) {
      continue;
    }
    if (line === '}') return { scope: { items }, nextIdx: i };

    const m = C4_CONSTRUCT_RE.exec(line);
    if (!m) continue; // unknown lines dropped silently for canonical purposes
    const kw = m[1];
    const args = splitC4Args(m[2]);
    const isBlock = m[3] === '{';

    if (C4_REL_KEYWORDS.has(kw)) {
      items.push({ kind: 'rel', rel: { kw, args } });
      continue;
    }
    if (C4_KEYWORDS.has(kw)) {
      const id = args[0] ?? '';
      const rest = args.slice(1);
      const decl: C4CDecl = { kw, id, args: rest, children: [] };
      if (isBlock && C4_BOUNDARY_KEYWORDS.has(kw)) {
        const sub = parseC4Scope(lines, i, false);
        decl.children = sub.scope.items;
        i = sub.nextIdx;
      }
      items.push({ kind: 'decl', decl });
      continue;
    }
    // Unknown keyword — silently dropped.
  }
  return { scope: { items }, nextIdx: i };
}

/** Walk the scope tree and collect every distinct user id in
 * alphabetical first-occurrence order. C4 keywords are excluded by
 * construction since only `decl.id` and `rel.args[0..1]` carry ids. */
function collectC4Ids(items: C4CItem[], out: Set<string>): void {
  for (const item of items) {
    if (item.kind === 'decl') {
      if (item.decl.id.length > 0) out.add(item.decl.id);
      collectC4Ids(item.decl.children, out);
    } else {
      // Rel(from, to, ...) — first two args are user ids.
      const from = item.rel.args[0] ?? '';
      const to = item.rel.args[1] ?? '';
      if (from.length > 0) out.add(from);
      if (to.length > 0) out.add(to);
    }
  }
}

function buildC4IdMap(items: C4CItem[]): Map<string, string> {
  const ids = new Set<string>();
  collectC4Ids(items, ids);
  const sorted = [...ids].sort();
  const map = new Map<string, string>();
  sorted.forEach((id, i) => map.set(id, nthIdentifier(i)));
  return map;
}

function remapC4Id(id: string, map: Map<string, string>): string {
  return map.get(id) ?? id;
}

/**
 * Emit a scope of C4 items: declarations come first, sorted by their
 * remapped id (Mermaid does not impose declaration order); relations
 * follow in source order (each rel is a directional fact).
 */
function emitC4Scope(items: C4CItem[], map: Map<string, string>, out: string[]): void {
  const decls = items.filter((i): i is Extract<C4CItem, { kind: 'decl' }> => i.kind === 'decl');
  const rels = items.filter((i): i is Extract<C4CItem, { kind: 'rel' }> => i.kind === 'rel');

  // Sort declarations by remapped id; this includes boundaries — their
  // CONTAINED items are recursively emitted in the same sort-decls-first,
  // preserve-rel-order pattern.
  const sortedDecls = [...decls].sort((a, b) =>
    remapC4Id(a.decl.id, map).localeCompare(remapC4Id(b.decl.id, map)),
  );
  for (const d of sortedDecls) {
    const remappedId = remapC4Id(d.decl.id, map);
    const argsList = [remappedId, ...d.decl.args].join(', ');
    if (d.decl.children.length === 0 && !C4_BOUNDARY_KEYWORDS.has(d.decl.kw)) {
      out.push(`${d.decl.kw}(${argsList})`);
    } else if (C4_BOUNDARY_KEYWORDS.has(d.decl.kw)) {
      out.push(`${d.decl.kw}(${argsList}) {`);
      emitC4Scope(d.decl.children, map, out);
      out.push(`}`);
    } else {
      // Non-boundary kw that somehow has children — emit as flat. (Not
      // expected but safe.)
      out.push(`${d.decl.kw}(${argsList})`);
    }
  }
  for (const r of rels) {
    const from = remapC4Id(r.rel.args[0] ?? '', map);
    const to = remapC4Id(r.rel.args[1] ?? '', map);
    const tail = r.rel.args.slice(2);
    const argsList = [from, to, ...tail].join(', ');
    out.push(`${r.rel.kw}(${argsList})`);
  }
}

function canonicalizeC4(lines: string[]): string {
  // First-line variant token (preserved verbatim — variants describe
  // different things and must not normalise across them).
  const header = lines[0];
  const { scope } = parseC4Scope(lines, 0, true);
  const map = buildC4IdMap(scope.items);
  const out: string[] = [header];
  emitC4Scope(scope.items, map, out);
  return out.join('\n');
}

// ─── mindmap canonical branch ───────────────────────────────────────────────

/**
 * mindmap canonical form (design §K3a mindmap row, §A6).
 *
 * Goals (per the Phase 15 implementation directive):
 *  - Normalise indentation to a single canonical (2 spaces per level).
 *  - Sort siblings within each parent alphabetically by label —
 *    Mermaid mindmap does not constrain sibling order, so two diagrams
 *    that differ only on sibling ordering must canonicalize equal.
 *  - Trim whitespace; drop blanks and comments.
 *  - Preserve shape decorations on each node verbatim (the trailing
 *    `((Circle))` / `(Round)` / `[Square]` / `{{Hex}}` / `))Cloud((` /
 *    `)Bang(` decoration distinguishes the visual shape and must NOT
 *    normalise across).
 *
 * Implementation: walk the raw lines, compute indent for each
 * non-blank line, build a tree by maintaining an indent-keyed stack
 * (same algorithm as `m2d.ts` parser). Then DFS-emit each node with
 * `'  '.repeat(depth)` indent, sorting children alphabetically by
 * their full trimmed text just before recursion.
 *
 * No identifier remapping — mindmap identifiers are usually the label
 * text itself and are short, meaningful, and not used as edge
 * endpoints (mindmap has no edges), so a remap would only obscure
 * diffs without buying equivalence.
 */

interface MindmapCanonNode {
  /** Trimmed line text WITH the original shape decoration intact. */
  text: string;
  children: MindmapCanonNode[];
}

function indentOfLine(line: string): number {
  let n = 0;
  for (const ch of line) {
    if (ch === ' ') n++;
    else if (ch === '\t') n += 2;
    else break;
  }
  return n;
}

function canonicalizeMindmap(rawLines: string[]): string {
  // Skip the `mindmap` header — find the first non-blank line; the
  // canonical output always starts with `mindmap`.
  let i = 0;
  while (i < rawLines.length) {
    const t = rawLines[i].trim();
    if (t.length === 0 || t.startsWith('%%')) {
      i++;
      continue;
    }
    if (t === 'mindmap') {
      i++;
    }
    break;
  }

  let root: MindmapCanonNode | null = null;
  // Stack of (indent, node) for active ancestors.
  const stack: Array<{ indent: number; node: MindmapCanonNode }> = [];

  for (; i < rawLines.length; i++) {
    const raw = rawLines[i];
    const trimmed = raw.trim();
    if (trimmed.length === 0) continue;
    if (trimmed.startsWith('%%')) continue;

    const indent = indentOfLine(raw);
    const node: MindmapCanonNode = { text: trimmed, children: [] };

    if (root === null) {
      root = node;
      stack.push({ indent, node });
      continue;
    }
    while (stack.length > 0 && stack[stack.length - 1].indent >= indent) {
      stack.pop();
    }
    if (stack.length === 0) {
      // Multiple roots; attach as a child of the existing root to
      // preserve content (the d2m emitter does the same).
      root.children.push(node);
      stack.push({ indent: 0, node: root });
      stack.push({ indent, node });
      continue;
    }
    stack[stack.length - 1].node.children.push(node);
    stack.push({ indent, node });
  }

  const out: string[] = ['mindmap'];
  function walk(node: MindmapCanonNode, depth: number): void {
    out.push(`${'  '.repeat(depth)}${node.text}`);
    const sorted = [...node.children].sort((a, b) => a.text.localeCompare(b.text));
    for (const c of sorted) walk(c, depth + 1);
  }
  if (root !== null) walk(root, 1);
  return out.join('\n');
}

// ─── gitGraph canonical branch ──────────────────────────────────────────────

/**
 * gitGraph canonical form (design §K3a gitGraph row, §A6).
 *
 * gitGraph is strictly time-ordered: `commit`, `branch X`, `checkout
 * X`, `merge X` directives execute against a stack-like model and
 * their interleaved order IS the diagram's meaning. The canonical
 * pipeline therefore:
 *  - Drops comment and blank lines (already done by the caller before
 *    dispatch).
 *  - Trims whitespace (already done by the caller).
 *  - Normalises every `commit ...` and `merge ...` line to a compact
 *    canonical surface form:
 *      * `commit` (no id, no tag, no type)
 *      * `commit id: "X"` (explicit id, no tag)
 *      * `commit tag: "T"` (no id, only tag)
 *      * `commit id: "X" tag: "T"` (both)
 *      * `merge X` (bare merge — id/tag clauses on merges are
 *        dropped to keep the canonical form stable; m2d drops them
 *        too, so the round-trip output is invariant under this).
 *    The `type:` modifier is dropped (it's a visual hint that m2d
 *    records in notes[] only).
 *  - PRESERVES the source order of all directives — never sorts.
 *
 * Identifier remapping: NOT applied. Commit ids and branch names are
 * meaningful labels (often referencing real git history); remapping
 * would obscure diffs without buying equivalence the round-trip
 * doesn't already provide.
 */
function canonicalizeGitGraph(lines: string[]): string {
  const out: string[] = ['gitGraph'];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (line === 'gitGraph') continue;

    // Commit directive — extract id / tag and re-emit canonically.
    const commitMatch = /^commit\b\s*(.*)$/.exec(line);
    if (commitMatch) {
      const clauses = parseGitGraphCommitClauses(commitMatch[1]);
      const parts: string[] = ['commit'];
      if (clauses.id !== null) parts.push(`id: "${clauses.id}"`);
      if (clauses.tag !== null) parts.push(`tag: "${clauses.tag}"`);
      out.push(parts.join(' '));
      continue;
    }

    // Merge directive — keep only the source branch (drop id/tag).
    const mergeMatch = /^merge\s+(\S+)/.exec(line);
    if (mergeMatch) {
      out.push(`merge ${mergeMatch[1]}`);
      continue;
    }

    // Branch directive — pass through verbatim (the bare branch name
    // is the canonical surface form).
    const branchMatch = /^branch\s+(\S+)\s*$/.exec(line);
    if (branchMatch) {
      out.push(`branch ${branchMatch[1]}`);
      continue;
    }

    // Checkout directive — pass through verbatim.
    const checkoutMatch = /^checkout\s+(\S+)\s*$/.exec(line);
    if (checkoutMatch) {
      out.push(`checkout ${checkoutMatch[1]}`);
      continue;
    }

    // cherry-pick / orientation — these are advanced constructs that
    // both m2d and d2m drop. The canonical form drops them too so two
    // diagrams that differ only in their advanced-construct directives
    // canonicalize equal.
    if (/^cherry-pick\b/.test(line)) continue;
    if (/^orientation\b/.test(line)) continue;

    // Unknown — drop silently for canonical purposes.
  }
  return out.join('\n');
}

/**
 * Same clause-parser as m2d.ts. Lifted here so canonical.ts doesn't
 * import from a converter folder (canonical.ts is the only normaliser
 * and stays self-contained).
 */
function parseGitGraphCommitClauses(rest: string): {
  id: string | null;
  tag: string | null;
} {
  let id: string | null = null;
  let tag: string | null = null;
  let s = rest.trim();
  for (let safety = 0; safety < 8 && s.length > 0; safety++) {
    const idMatch = /^id:\s*"([^"]*)"\s*/.exec(s);
    if (idMatch) {
      id = idMatch[1];
      s = s.slice(idMatch[0].length);
      continue;
    }
    const tagMatch = /^tag:\s*"([^"]*)"\s*/.exec(s);
    if (tagMatch) {
      tag = tagMatch[1];
      s = s.slice(tagMatch[0].length);
      continue;
    }
    const typeMatch = /^type:\s*\w+\s*/.exec(s);
    if (typeMatch) {
      s = s.slice(typeMatch[0].length);
      continue;
    }
    break;
  }
  return { id, tag };
}

// ─── block-beta canonical branch ────────────────────────────────────────────

/**
 * block-beta canonical form (design §K3a block-beta row, §A6).
 *
 * Goals (per Phase 17 directive):
 *  - Preserve the `columns N` directive verbatim — column count is
 *    semantically meaningful for grid layout.
 *  - Preserve source order of block-declaration rows (each row's
 *    vertical position is meaningful) AND within-row block order (each
 *    column slot is meaningful).
 *  - Preserve nested `block:id ... end` contents in source order
 *    (rows inside a container carry the same row-position semantics).
 *  - Preserve arrow (`A --> B`) lines in source order — they are
 *    directional facts.
 *  - Trim whitespace, drop blank lines and `%%` comment lines (already
 *    done by the caller before dispatch).
 *  - Remap block identifiers A, B, C, ... by alphabetical first-
 *    occurrence so graph-isomorphic diagrams with renamed blocks
 *    canonicalize equal. Identifiers in block-beta are user-defined
 *    labels with no semantic role beyond cross-reference from arrows.
 *  - Drop `["label"]` decorations when the label matches the id and
 *    keep them otherwise so two surface forms that mean the same thing
 *    converge.
 *
 * Implementation: walk lines, scope-aware (track `block:id` / `end`
 * pairs), collect ids in first-occurrence order, remap, re-emit.
 */
function canonicalizeBlockBeta(lines: string[]): string {
  // First pass: collect all bare identifiers (block ids, arrow
  // endpoints, container ids). Reserved words skipped.
  const blockBetaReserved = new Set<string>(['block-beta', 'columns', 'block', 'end', 'space']);
  const collected: string[] = [];
  const seen = new Set<string>();

  function recordId(tok: string): void {
    if (blockBetaReserved.has(tok)) return;
    if (/^[0-9]+$/.test(tok)) return; // colspan numbers
    if (seen.has(tok)) return;
    seen.add(tok);
    collected.push(tok);
  }

  /**
   * Strip `["..."]` regions so internal label text doesn't pollute
   * identifier collection. We also strip `[bare label]` (no quotes).
   */
  function stripLabelRegions(line: string): string {
    return line.replace(/\[[^\]]*\]/g, ' ');
  }

  for (const line of lines) {
    if (line === 'block-beta') continue;
    if (/^columns\s+\d+/.test(line)) continue;
    if (line === 'end') continue;
    // `block:id`
    const cm = /^block:([A-Za-z0-9_-]+)/.exec(line);
    if (cm) {
      recordId(cm[1]);
      continue;
    }
    // Arrow line.
    const am = /^([A-Za-z0-9_-]+)\s*-->\s*(?:\|[^|]*\|\s*)?([A-Za-z0-9_-]+)/.exec(line);
    if (am) {
      recordId(am[1]);
      recordId(am[2]);
      continue;
    }
    // Block declaration line (one or more blocks). Tokenise by
    // whitespace AFTER stripping bracket regions.
    const stripped = stripLabelRegions(line);
    const tokens = stripped.split(/\s+/).filter((t) => t.length > 0);
    for (const tok of tokens) {
      // Strip optional `:N` colspan suffix.
      const bareId = tok.split(':')[0];
      recordId(bareId);
    }
  }

  // Build remap: A, B, C, ... in collection order.
  const map = new Map<string, string>();
  collected.forEach((tok, idx) => map.set(tok, nthIdentifier(idx)));

  function remap(tok: string): string {
    return map.get(tok) ?? tok;
  }

  // Second pass: re-emit lines with remapped ids and normalised forms.
  const out: string[] = ['block-beta'];
  for (const line of lines) {
    if (line === 'block-beta') continue;

    // columns N directive — preserved verbatim (count is meaningful).
    const colMatch = /^columns\s+(\d+)\s*$/.exec(line);
    if (colMatch) {
      out.push(`columns ${colMatch[1]}`);
      continue;
    }

    // `end` closes a container.
    if (line === 'end') {
      out.push('end');
      continue;
    }

    // `block:id` opens a container.
    const cm = /^block:([A-Za-z0-9_-]+)\s*$/.exec(line);
    if (cm) {
      out.push(`block:${remap(cm[1])}`);
      continue;
    }

    // Arrow line `A --> B` or `A -->|label| B`.
    const am = /^([A-Za-z0-9_-]+)\s*-->\s*(?:\|([^|]*)\|\s*)?([A-Za-z0-9_-]+)\s*$/.exec(line);
    if (am) {
      const src = remap(am[1]);
      const tgt = remap(am[3]);
      const label = am[2];
      if (label !== undefined && label.length > 0) {
        out.push(`${src} -->|${label}| ${tgt}`);
      } else {
        out.push(`${src} --> ${tgt}`);
      }
      continue;
    }

    // Block declaration line — tokenise into block tokens.
    const tokenParts: string[] = [];
    let i = 0;
    while (i < line.length) {
      while (i < line.length && /\s/.test(line[i])) i++;
      if (i >= line.length) break;
      // Identifier.
      const idStart = i;
      while (i < line.length && /[A-Za-z0-9_-]/.test(line[i])) i++;
      if (i === idStart) {
        // Unknown char — drop the rest of the line.
        break;
      }
      const id = line.slice(idStart, i);
      let label: string | null = null;
      let explicitLabel = false;
      let colspan = 1;
      // Optional `[...]` label.
      if (i < line.length && line[i] === '[') {
        const close = line.indexOf(']', i + 1);
        if (close === -1) break;
        let inner = line.slice(i + 1, close).trim();
        if (inner.startsWith('"') && inner.endsWith('"') && inner.length >= 2) {
          inner = inner.slice(1, -1);
        }
        label = inner;
        explicitLabel = true;
        i = close + 1;
      }
      // Optional `:N` colspan.
      if (i < line.length && line[i] === ':') {
        const numStart = i + 1;
        let j = numStart;
        while (j < line.length && /[0-9]/.test(line[j])) j++;
        if (j > numStart) {
          colspan = Number(line.slice(numStart, j));
          i = j;
        }
      }
      // Re-emit token: id["label"]? (when explicit and label !== id) :N (when >1).
      const remappedId = id === 'space' ? 'space' : remap(id);
      let tok = remappedId;
      if (explicitLabel && label !== null && label !== id) {
        tok = `${remappedId}["${label}"]`;
      }
      if (colspan > 1) tok = `${tok}:${colspan}`;
      tokenParts.push(tok);
    }
    if (tokenParts.length > 0) {
      out.push(tokenParts.join(' '));
    }
  }
  return out.join('\n');
}

// ─── architecture-beta canonical branch ─────────────────────────────────────

/**
 * architecture-beta canonical form (design §K3a architecture-beta row,
 * §A6, Phase 18).
 *
 * Goals (per Phase 18 directive):
 *  - Sort `service`/`group` declarations within the same level by id
 *    (declarations are unordered facts about which nodes exist).
 *  - Preserve connection (`A:R -- L:B` / `A:R --> L:B`) order — these
 *    are directional facts whose source order is meaningful for the
 *    reader even though reordering them doesn't change diagram meaning.
 *  - Apply identifier remapping (services and groups have user ids).
 *  - Drop comments/blanks; trim whitespace (already done by caller).
 *  - Preserve icon name verbatim (a service's icon is part of its
 *    identity, including unknown names — round-trip via `data-tw-icon`).
 *
 * Implementation: walk lines, collect ids in first-occurrence order
 * (declarations contribute first, then connection endpoints), remap,
 * partition into declarations vs connections, sort declarations by
 * remapped id within the (group-decls, top-level-services,
 * in-group-services) buckets, append connections in source order.
 */
function canonicalizeArchitectureBeta(lines: string[]): string {
  const archReserved = new Set<string>(['architecture-beta', 'service', 'group', 'in']);
  const collected: string[] = [];
  const seen = new Set<string>();

  function recordId(tok: string): void {
    if (archReserved.has(tok)) return;
    if (seen.has(tok)) return;
    seen.add(tok);
    collected.push(tok);
  }

  const nodeRe = /^(service|group)\s+([A-Za-z0-9_-]+)(?:\(([^)]*)\))?(?:\[([^\]]*)\])?(?:\s+in\s+([A-Za-z0-9_-]+))?\s*$/;
  const connRe = /^([A-Za-z0-9_-]+):([LRTB])\s*(-->|--)\s*([LRTB]):([A-Za-z0-9_-]+)\s*$/;

  for (const line of lines) {
    if (line === 'architecture-beta') continue;
    const nm = nodeRe.exec(line);
    if (nm) {
      recordId(nm[2]);
      if (nm[5] !== undefined) recordId(nm[5]);
      continue;
    }
    const cm = connRe.exec(line);
    if (cm) {
      recordId(cm[1]);
      recordId(cm[5]);
      continue;
    }
  }

  const map = new Map<string, string>();
  collected.forEach((tok, idx) => map.set(tok, nthIdentifier(idx)));

  function remap(tok: string): string {
    return map.get(tok) ?? tok;
  }

  // Bucket declarations and connections. Within declarations, separate
  // groups, top-level services, and in-group services; sort each by
  // remapped id so unordered facts collapse to a canonical order.
  interface NodeDecl {
    kind: 'service' | 'group';
    id: string;
    icon: string;
    label: string;
    inGroup: string | null;
  }
  const groupDecls: NodeDecl[] = [];
  const topServiceDecls: NodeDecl[] = [];
  const inGroupServiceDecls: NodeDecl[] = [];
  const connLines: string[] = [];

  for (const line of lines) {
    if (line === 'architecture-beta') continue;
    const nm = nodeRe.exec(line);
    if (nm) {
      const kind = nm[1] as 'service' | 'group';
      const id = remap(nm[2]);
      const icon = (nm[3] ?? '').trim();
      const label = (nm[4] ?? '').trim();
      const inGroup = nm[5] !== undefined ? remap(nm[5]) : null;
      const decl: NodeDecl = { kind, id, icon, label, inGroup };
      if (kind === 'group') groupDecls.push(decl);
      else if (inGroup !== null) inGroupServiceDecls.push(decl);
      else topServiceDecls.push(decl);
      continue;
    }
    const cm = connRe.exec(line);
    if (cm) {
      const src = remap(cm[1]);
      const sideFrom = cm[2];
      const arrow = cm[3];
      const sideTo = cm[4];
      const tgt = remap(cm[5]);
      connLines.push(`${src}:${sideFrom} ${arrow} ${sideTo}:${tgt}`);
      continue;
    }
    // Unknown line — preserve verbatim after id remapping (best effort).
    connLines.push(line);
  }

  function emitDecl(d: NodeDecl): string {
    const iconPart = d.icon.length > 0 ? `(${d.icon})` : '';
    const labelPart = d.label.length > 0 ? `[${d.label}]` : '';
    if (d.kind === 'group') {
      return `group ${d.id}${iconPart}${labelPart}`;
    }
    const inPart = d.inGroup !== null ? ` in ${d.inGroup}` : '';
    return `service ${d.id}${iconPart}${labelPart}${inPart}`;
  }

  groupDecls.sort((a, b) => a.id.localeCompare(b.id));
  topServiceDecls.sort((a, b) => a.id.localeCompare(b.id));
  inGroupServiceDecls.sort((a, b) => {
    const k = (a.inGroup ?? '').localeCompare(b.inGroup ?? '');
    return k !== 0 ? k : a.id.localeCompare(b.id);
  });

  const out: string[] = ['architecture-beta'];
  for (const d of groupDecls) out.push(emitDecl(d));
  for (const d of topServiceDecls) out.push(emitDecl(d));
  for (const d of inGroupServiceDecls) out.push(emitDecl(d));
  for (const c of connLines) out.push(c);
  return out.join('\n');
}
