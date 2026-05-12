/**
 * Flowchart Mermaid → draw.io converter (design D5, §K3a flowchart row,
 * §A5 flowchart row).
 *
 * Parsing strategy (decision documented per Phase 7 task brief): we
 * use a **hand-rolled regex parser** for the documented 12-fixture
 * subset rather than `@mermaid-js/parser`. Rationale: `@mermaid-js/parser`
 * v0.3.0 exposes typed `parse(...)` overloads for `info | packet | pie
 * | architecture | gitGraph` — flowchart is NOT in the public API. The
 * mermaid main package owns flowchart parsing internally but does not
 * expose its AST. Per the design A5 clause "It's better to ship
 * correctly for the documented subset than to over-engineer with a
 * brittle dependency", we parse the 12-fixture subset directly.
 *
 * Layout strategy: the design suggests `elkjs` for initial node
 * positions. `elkjs.layout()` is async, but the `Converter` contract is
 * sync (`(text) => {xml, notes}`). Positions are not asserted by A5 or
 * round-tripped through A6 — they only affect visual rendering inside
 * the draw.io iframe. We compute a simple deterministic grid layout
 * (subgraph members stacked vertically inside their swimlane; top-level
 * nodes laid out on a horizontal/vertical line per direction) so the
 * converter stays sync and round-trip-correct without depending on
 * `elkjs`'s async API.
 *
 * Output: a `<mxfile>` wrapper containing a single `<diagram>` whose
 * payload is a plain (un-deflated) `<mxGraphModel>`. The flowchart
 * direction is preserved in an XML comment so `drawioToMermaid` can
 * recover it.
 */

import type { ConversionResult } from '../registry';

type Direction = 'TD' | 'TB' | 'LR' | 'BT' | 'RL';

interface NodeShape {
  /** Mermaid identifier (e.g. `A`). */
  id: string;
  /** Label text (e.g. `Square Box` from `A[Square Box]`). Default = id. */
  label: string;
  /** Shape kind derived from the bracket form. */
  shape: 'rect' | 'round' | 'diamond' | 'circle' | 'parallelogram';
  /** Optional subgraph id; null = top-level. */
  parent: string | null;
}

interface EdgeRecord {
  source: string;
  target: string;
  /** Edge label (from `-- text -->` or `-- "text" -->`); empty for unlabelled. */
  label: string;
  /** Visual style. */
  style: 'solid' | 'dashed' | 'thick';
}

interface SubgraphRecord {
  id: string;
  /** Display title; defaults to id. */
  title: string;
}

interface Parsed {
  direction: Direction;
  nodes: NodeShape[];
  edges: EdgeRecord[];
  subgraphs: SubgraphRecord[];
  notes: string[];
}

// ─── tokenization helpers ───────────────────────────────────────────────────

const HEADER_RE = /^(?:flowchart|graph)\s+(TD|TB|LR|BT|RL)\s*$/;

/**
 * Parse a single node-with-shape expression starting at position 0 of
 * `s`. Returns `{node, rest}` where `rest` is the slice of `s` after
 * the parsed node form (including any decorator).
 *
 * Forms recognised (longest-first, per K3a):
 *   `A((Circle))`           → circle
 *   `A[/Parallelogram/]`    → parallelogram
 *   `A[Box]`                → rect
 *   `A(Round)`              → round (ellipse)
 *   `A{Diamond}`            → diamond
 *   `A`                     → bare identifier (no shape decorator)
 */
function readNodeAtStart(
  s: string,
): { id: string; label: string; shape: NodeShape['shape']; consumed: number } | null {
  const m = /^([A-Za-z_][A-Za-z0-9_]*)/.exec(s);
  if (!m) return null;
  const id = m[1];
  const i = id.length;
  // Try shape decorators in length-priority order.
  // ((label))
  if (s.startsWith('((', i)) {
    const end = s.indexOf('))', i + 2);
    if (end !== -1) {
      const label = s.slice(i + 2, end);
      return { id, label: stripQuotes(label) || id, shape: 'circle', consumed: end + 2 };
    }
  }
  // [/label/]
  if (s.startsWith('[/', i)) {
    const end = s.indexOf('/]', i + 2);
    if (end !== -1) {
      const label = s.slice(i + 2, end);
      return { id, label: stripQuotes(label) || id, shape: 'parallelogram', consumed: end + 2 };
    }
  }
  // [label]
  if (s.startsWith('[', i)) {
    const end = s.indexOf(']', i + 1);
    if (end !== -1) {
      const label = s.slice(i + 1, end);
      return { id, label: stripQuotes(label) || id, shape: 'rect', consumed: end + 1 };
    }
  }
  // (label)
  if (s.startsWith('(', i)) {
    const end = s.indexOf(')', i + 1);
    if (end !== -1) {
      const label = s.slice(i + 1, end);
      return { id, label: stripQuotes(label) || id, shape: 'round', consumed: end + 1 };
    }
  }
  // {label}
  if (s.startsWith('{', i)) {
    const end = s.indexOf('}', i + 1);
    if (end !== -1) {
      const label = s.slice(i + 1, end);
      return { id, label: stripQuotes(label) || id, shape: 'diamond', consumed: end + 1 };
    }
  }
  // Bare id, no shape decorator.
  return { id, label: id, shape: 'rect', consumed: i };
}

function stripQuotes(s: string): string {
  const t = s.trim();
  if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) {
    return t.slice(1, -1);
  }
  return t;
}

/**
 * Match an arrow starting at position 0 of `s`. Captures style and
 * optional label. Returns null if no arrow.
 *
 * Forms (longest match first):
 *   `-- "label" -->`   solid labelled
 *   `-- label -->`     solid labelled
 *   `==> `             thick
 *   `-.-> `            dashed
 *   `--> `             solid
 */
function readArrowAtStart(
  s: string,
): { style: EdgeRecord['style']; label: string; consumed: number } | null {
  // Trim leading whitespace (callers pass already-trimmed-on-left strings;
  // this is defensive).
  let i = 0;
  while (i < s.length && s[i] === ' ') i++;

  // Solid labelled: `-- TEXT -->` or `-- "TEXT" -->`.
  const labelled = /^--\s+(?:"([^"]*)"|([^"\s][^-]*?))\s+-->/.exec(s.slice(i));
  if (labelled) {
    const label = labelled[1] ?? labelled[2] ?? '';
    return { style: 'solid', label: label.trim(), consumed: i + labelled[0].length };
  }

  // Thick: `==>`.
  if (s.startsWith('==>', i)) {
    return { style: 'thick', label: '', consumed: i + 3 };
  }
  // Dashed: `-.->`.
  if (s.startsWith('-.->', i)) {
    return { style: 'dashed', label: '', consumed: i + 4 };
  }
  // Solid: `-->`.
  if (s.startsWith('-->', i)) {
    return { style: 'solid', label: '', consumed: i + 3 };
  }
  return null;
}

// ─── main parser ────────────────────────────────────────────────────────────

function parseMermaid(text: string): Parsed {
  const out: Parsed = {
    direction: 'TD',
    nodes: [],
    edges: [],
    subgraphs: [],
    notes: [],
  };
  const seenNodes = new Map<string, NodeShape>();
  const subgraphStack: string[] = [];

  const rawLines = text.split(/\r?\n/);
  for (const raw of rawLines) {
    const line = raw.trim();
    if (line.length === 0) continue;
    if (line.startsWith('%%')) continue;

    // Header.
    const h = HEADER_RE.exec(line);
    if (h) {
      out.direction = h[1] as Direction;
      continue;
    }

    // Subgraph open: `subgraph NAME` or `subgraph NAME [title]`.
    if (line.startsWith('subgraph ')) {
      const rest = line.slice('subgraph '.length).trim();
      // Subgraph names follow same id rules; optional `[Title]` after id.
      const idMatch = /^([A-Za-z_][A-Za-z0-9_]*)/.exec(rest);
      if (idMatch) {
        const id = idMatch[1];
        let title = id;
        const after = rest.slice(idMatch[0].length).trim();
        if (after.startsWith('[') && after.endsWith(']')) {
          title = stripQuotes(after.slice(1, -1)) || id;
        }
        out.subgraphs.push({ id, title });
        subgraphStack.push(id);
      } else {
        out.notes.push(`unparseable subgraph header: ${line}`);
      }
      continue;
    }

    if (line === 'end') {
      subgraphStack.pop();
      continue;
    }

    // Edge chain: parse node — arrow — node [— arrow — node …].
    const consumed = consumeChain(line, out, seenNodes, subgraphStack);
    if (!consumed) {
      out.notes.push(`unrecognised line: ${line}`);
    }
  }

  return out;
}

/**
 * Consume an edge chain like `A --> B`, `A[Box] --> B`, `A --> B --> C`,
 * or a standalone `A[Box]`. Mutates `out` and returns true on success.
 */
function consumeChain(
  line: string,
  out: Parsed,
  seenNodes: Map<string, NodeShape>,
  subgraphStack: string[],
): boolean {
  let s = line;
  // Parse first node.
  const first = readNodeAtStart(s);
  if (!first) return false;
  registerNode(first, seenNodes, out, subgraphStack);
  s = s.slice(first.consumed).trimStart();
  let prevId = first.id;

  // Loop: arrow — node, arrow — node, ...
  let sawArrow = false;
  while (s.length > 0) {
    const arrow = readArrowAtStart(s);
    if (!arrow) break;
    sawArrow = true;
    s = s.slice(arrow.consumed).trimStart();
    const next = readNodeAtStart(s);
    if (!next) {
      out.notes.push(`dangling arrow at end of: ${line}`);
      return false;
    }
    registerNode(next, seenNodes, out, subgraphStack);
    out.edges.push({
      source: prevId,
      target: next.id,
      label: arrow.label,
      style: arrow.style,
    });
    s = s.slice(next.consumed).trimStart();
    prevId = next.id;
  }

  // Standalone node (no arrows): still a valid line if we matched a node.
  if (!sawArrow && s.length > 0) {
    out.notes.push(`trailing tokens after node: ${s}`);
    return false;
  }
  return true;
}

function registerNode(
  parsed: { id: string; label: string; shape: NodeShape['shape'] },
  seenNodes: Map<string, NodeShape>,
  out: Parsed,
  subgraphStack: string[],
): void {
  const existing = seenNodes.get(parsed.id);
  if (existing) {
    // Upgrade shape/label if the more recent occurrence carries info.
    // (e.g. `A` seen first as bare, then `A[Box]` upgrades).
    if (existing.shape === 'rect' && existing.label === parsed.id && parsed.label !== parsed.id) {
      existing.label = parsed.label;
      existing.shape = parsed.shape;
    }
    return;
  }
  const node: NodeShape = {
    id: parsed.id,
    label: parsed.label,
    shape: parsed.shape,
    parent: subgraphStack.length > 0 ? subgraphStack[subgraphStack.length - 1] : null,
  };
  seenNodes.set(parsed.id, node);
  out.nodes.push(node);
}

// ─── XML emission ───────────────────────────────────────────────────────────

const STYLE_FOR_SHAPE: Record<NodeShape['shape'], string> = {
  rect: 'rounded=0;whiteSpace=wrap;html=1;',
  round: 'ellipse;whiteSpace=wrap;html=1;',
  diamond: 'rhombus;whiteSpace=wrap;html=1;',
  circle: 'ellipse;perimeter=ellipsePerimeter;whiteSpace=wrap;html=1;',
  parallelogram: 'shape=parallelogram;perimeter=parallelogramPerimeter;whiteSpace=wrap;html=1;',
};

const STYLE_FOR_EDGE: Record<EdgeRecord['style'], string> = {
  solid: 'endArrow=classic;html=1;',
  dashed: 'endArrow=classic;dashed=1;html=1;',
  thick: 'endArrow=classic;strokeWidth=2;html=1;',
};

/** XML-escape a string for attribute or element content. */
function xmlEscape(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

interface Layout {
  positions: Map<string, { x: number; y: number; width: number; height: number }>;
}

/**
 * Compute deterministic positions for every node (top-level and inside
 * subgraphs). The layout is intentionally simple — drawio re-lays out
 * on first edit anyway, and round-trip A6 doesn't depend on coordinates.
 */
function computeLayout(parsed: Parsed): Layout {
  const positions = new Map<string, { x: number; y: number; width: number; height: number }>();
  const NODE_W = 120;
  const NODE_H = 40;
  const GAP_X = 40;
  const GAP_Y = 40;

  // Group nodes by parent.
  const groups = new Map<string | null, NodeShape[]>();
  for (const n of parsed.nodes) {
    const arr = groups.get(n.parent) ?? [];
    arr.push(n);
    groups.set(n.parent, arr);
  }

  const horizontal = parsed.direction === 'LR' || parsed.direction === 'RL';
  let topY = 40;
  // Layout subgraph swimlanes first.
  for (const sg of parsed.subgraphs) {
    const members = groups.get(sg.id) ?? [];
    const innerCount = Math.max(members.length, 1);
    const swW = horizontal
      ? innerCount * (NODE_W + GAP_X) + GAP_X
      : NODE_W + 2 * GAP_X;
    const swH = horizontal
      ? NODE_H + 2 * GAP_Y
      : innerCount * (NODE_H + GAP_Y) + GAP_Y;
    positions.set(sg.id, { x: 40, y: topY, width: swW, height: swH });
    members.forEach((n, idx) => {
      const ix = horizontal ? GAP_X + idx * (NODE_W + GAP_X) : GAP_X;
      const iy = horizontal ? GAP_Y : GAP_Y + idx * (NODE_H + GAP_Y);
      positions.set(n.id, { x: ix, y: iy, width: NODE_W, height: NODE_H });
    });
    topY += swH + GAP_Y;
  }
  // Layout top-level nodes (parent === null).
  const tops = groups.get(null) ?? [];
  tops.forEach((n, idx) => {
    const x = horizontal ? 40 + idx * (NODE_W + GAP_X) : 40;
    const y = horizontal ? topY : topY + idx * (NODE_H + GAP_Y);
    positions.set(n.id, { x, y, width: NODE_W, height: NODE_H });
  });

  return { positions };
}

export function mermaidToDrawio(text: string): ConversionResult {
  const parsed = parseMermaid(text);
  const layout = computeLayout(parsed);

  const idMap = new Map<string, string>();
  let nextCellId = 2; // 0 and 1 are reserved for root + layer.
  function cellId(mermaidId: string): string {
    const existing = idMap.get(mermaidId);
    if (existing) return existing;
    const id = String(nextCellId++);
    idMap.set(mermaidId, id);
    return id;
  }

  const cells: string[] = [];
  cells.push('<mxCell id="0" />');
  cells.push('<mxCell id="1" parent="0" />');

  // Emit subgraph swimlanes (parent=1).
  for (const sg of parsed.subgraphs) {
    const id = cellId(sg.id);
    const pos = layout.positions.get(sg.id);
    if (!pos) continue;
    cells.push(
      `<mxCell id="${id}" value="${xmlEscape(sg.title)}" style="swimlane;whiteSpace=wrap;html=1;" vertex="1" parent="1">` +
        `<mxGeometry x="${pos.x}" y="${pos.y}" width="${pos.width}" height="${pos.height}" as="geometry"/>` +
        `</mxCell>`,
    );
  }

  // Emit nodes.
  for (const n of parsed.nodes) {
    const id = cellId(n.id);
    const parent = n.parent ? cellId(n.parent) : '1';
    const pos = layout.positions.get(n.id);
    if (!pos) continue;
    cells.push(
      `<mxCell id="${id}" value="${xmlEscape(n.label)}" style="${STYLE_FOR_SHAPE[n.shape]}" vertex="1" parent="${parent}">` +
        `<mxGeometry x="${pos.x}" y="${pos.y}" width="${pos.width}" height="${pos.height}" as="geometry"/>` +
        `</mxCell>`,
    );
  }

  // Emit edges.
  for (const e of parsed.edges) {
    const id = String(nextCellId++);
    const source = cellId(e.source);
    const target = cellId(e.target);
    cells.push(
      `<mxCell id="${id}" value="${xmlEscape(e.label)}" style="${STYLE_FOR_EDGE[e.style]}" edge="1" parent="1" source="${source}" target="${target}">` +
        `<mxGeometry relative="1" as="geometry"/>` +
        `</mxCell>`,
    );
  }

  // The flowchart direction is preserved in a comment so d2m can recover
  // it (round-trip A6).
  const directionComment = `<!-- tw:flowchart-direction=${parsed.direction} -->`;

  const xml =
    `<mxfile host="thousand-words">` +
    `<diagram id="flowchart" name="Flowchart">` +
    directionComment +
    `<mxGraphModel dx="800" dy="600" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1">` +
    `<root>` +
    cells.join('') +
    `</root>` +
    `</mxGraphModel>` +
    `</diagram>` +
    `</mxfile>`;

  return { xml, notes: parsed.notes };
}
