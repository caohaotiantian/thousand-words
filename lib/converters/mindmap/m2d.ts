/**
 * mindmap Mermaid → draw.io converter (design D5, §K3a mindmap row,
 * §A5 mindmap row).
 *
 * Phase 15 covers Mermaid's `mindmap` first-line token. Mermaid's
 * `mindmap` is indentation-based — sibling order is unconstrained,
 * depth encodes parent-child, every node is a rectangle whose
 * decoration (`((Circle))`, `(Round)`, `[Square]`, `{{Hex}}`,
 * `))Cloud((`, `)Bang(`) chooses a shape variant.
 *
 * Parsing strategy: hand-rolled (no `@mermaid-js/parser` support).
 * Walk lines, compute indentation (leading-space count), maintain a
 * stack of `(indent, node)` pairs to recover the parent chain. New
 * line whose indent > top-of-stack indent is a child of the top; new
 * line whose indent ≤ top-of-stack indent pops the stack until the
 * top has indent < current, then attaches there.
 *
 * Shape mapping (§K3a mindmap row): every node is a `rounded=1`
 * rectangle from `general`; the shape decoration on the Mermaid line
 * varies the trailing style segment so the user can tell shapes apart
 * in the canvas:
 *   default            → rounded=1
 *   id(Round)          → rounded=1;arcSize=40
 *   id((Circle))       → ellipse;rounded=1
 *   id[Square]         → rounded=0 (the only non-rounded variant —
 *                        retained as a distinct shape per the K3a
 *                        notes column even though it conflicts with
 *                        the row's headline "rounded=1" — the
 *                        rounded=1 is the family default and per-shape
 *                        overrides apply)
 *   id{{Hex}}          → shape=hexagon;rounded=1
 *   id))Cloud((        → shape=cloud;rounded=1
 *   id)Bang(           → shape=mxgraph.cisco.misc.lightning_bolt;rounded=1
 *
 * The original surface-syntax shape is preserved on `data-tw-shape`
 * so d2m re-emits the same decoration even when several decorations
 * map to similar drawio styles.
 *
 * Tree structure: each node's `parent` mxCell attribute references the
 * cell of its immediate enclosing-indent ancestor. The diagram root
 * is mxCell `1`. In ADDITION to the parent-attribute hierarchy we
 * emit a tree edge per parent→child relation so the drawio canvas
 * renders the tree visually. Tree edges carry
 * `data-tw-mindmap-edge="1"` so the d2m converter recognises and
 * drops them (otherwise d2m would re-emit them as explicit branches,
 * inflating the round-trip output).
 *
 * Round-trip metadata via `data-tw-*`:
 *  - `data-tw-id`        — original Mermaid identifier (the text
 *                          before any shape decoration). When the
 *                          line has no shape decoration the id is the
 *                          full trimmed line text (i.e. id = label),
 *                          which round-trips losslessly.
 *  - `data-tw-shape`     — `default` | `round` | `circle` | `square`
 *                          | `hex` | `cloud` | `bang`.
 *  - `data-tw-mindmap-edge` — `1` on tree edges (so d2m drops them).
 *
 * Layout: deterministic grid. Children stack vertically below their
 * parent at x = parent.x + INDENT_X. Layout fidelity is not asserted
 * by A5 or A6.
 */

import type { ConversionResult } from '../registry';

// ─── parsed IR ──────────────────────────────────────────────────────────────

type ShapeName = 'default' | 'round' | 'circle' | 'square' | 'hex' | 'cloud' | 'bang';

interface MindNode {
  /** Internal cell id (assigned in DFS order). */
  internalId: string;
  /** Mermaid id text (everything before the shape decoration, trimmed). */
  mermaidId: string;
  /** Label text. For default-shape lines, equal to `mermaidId`. */
  label: string;
  shape: ShapeName;
  indent: number;
  children: MindNode[];
}

interface Parsed {
  root: MindNode | null;
  notes: string[];
}

// ─── line-level parser ──────────────────────────────────────────────────────

/**
 * Parse a single trimmed mindmap line into id, label, shape. The
 * trimmed line MUST NOT include leading whitespace.
 *
 * Recognised forms (longest decoration first to avoid greedy mismatches):
 *   id))label((   → cloud  (must check before `)bang(` because the `))` is two chars)
 *   id)label(     → bang
 *   id((label))   → circle (must check before `(round)` for the same reason)
 *   id{{label}}   → hex    (must check before `{label}` — Mermaid mindmap
 *                           accepts `{{...}}` but `{...}` is not a documented
 *                           mindmap shape, so we don't strip a `{...}` form)
 *   id[label]     → square
 *   id(label)     → round
 *   id            → default (label === id === whole trimmed line)
 *
 * When the matched id is empty (e.g. line starts with `((Origin))` and
 * has nothing before it), the id falls back to the label so the round
 * trip stays sensible. This handles Mermaid's central root form which
 * usually does carry a textual prefix (`root((Origin))`) but tolerates
 * the rare bare form too.
 */
function parseLine(trimmed: string): { id: string; label: string; shape: ShapeName } {
  // Cloud: `id))label((`
  let m = /^(.*?)\)\)\s*([^()]*?)\s*\(\(\s*$/.exec(trimmed);
  if (m) {
    const id = m[1].trim();
    const label = m[2];
    return { id: id.length > 0 ? id : label, label, shape: 'cloud' };
  }
  // Circle: `id((label))`
  m = /^(.*?)\(\(\s*([^()]*?)\s*\)\)\s*$/.exec(trimmed);
  if (m) {
    const id = m[1].trim();
    const label = m[2];
    return { id: id.length > 0 ? id : label, label, shape: 'circle' };
  }
  // Bang: `id)label(`
  m = /^(.*?)\)\s*([^()]*?)\s*\(\s*$/.exec(trimmed);
  if (m) {
    const id = m[1].trim();
    const label = m[2];
    return { id: id.length > 0 ? id : label, label, shape: 'bang' };
  }
  // Hex: `id{{label}}`
  m = /^(.*?)\{\{\s*([^{}]*?)\s*\}\}\s*$/.exec(trimmed);
  if (m) {
    const id = m[1].trim();
    const label = m[2];
    return { id: id.length > 0 ? id : label, label, shape: 'hex' };
  }
  // Square: `id[label]`
  m = /^(.*?)\[\s*([^\[\]]*?)\s*\]\s*$/.exec(trimmed);
  if (m) {
    const id = m[1].trim();
    const label = m[2];
    return { id: id.length > 0 ? id : label, label, shape: 'square' };
  }
  // Round: `id(label)`
  m = /^(.*?)\(\s*([^()]*?)\s*\)\s*$/.exec(trimmed);
  if (m) {
    const id = m[1].trim();
    const label = m[2];
    return { id: id.length > 0 ? id : label, label, shape: 'round' };
  }
  // Default: whole line is id + label.
  return { id: trimmed, label: trimmed, shape: 'default' };
}

function parseMermaid(text: string): Parsed {
  const notes: string[] = [];
  const rawLines = text.split(/\r?\n/);

  // Find the first non-blank, non-comment line; expect `mindmap`.
  // Skip past it. Then process remaining lines.
  let i = 0;
  while (i < rawLines.length) {
    const t = rawLines[i].trim();
    if (t.length === 0 || t.startsWith('%%')) {
      i++;
      continue;
    }
    if (t !== 'mindmap') {
      notes.push(`expected 'mindmap' header, got: ${t}`);
    }
    i++;
    break;
  }

  // Compute indent (leading spaces; tabs treated as 2 spaces — Mermaid
  // docs use 2-space indent in every example).
  function indentOf(line: string): number {
    let n = 0;
    for (const ch of line) {
      if (ch === ' ') n++;
      else if (ch === '\t') n += 2;
      else break;
    }
    return n;
  }

  let nextInternal = 2;
  function newId(): string {
    const id = String(nextInternal);
    nextInternal += 1;
    return id;
  }

  let root: MindNode | null = null;
  // Stack of ancestors at strictly increasing indent levels.
  const stack: MindNode[] = [];

  for (; i < rawLines.length; i++) {
    const raw = rawLines[i];
    const trimmed = raw.trim();
    if (trimmed.length === 0) continue;
    if (trimmed.startsWith('%%')) continue;

    const indent = indentOf(raw);
    const parsed = parseLine(trimmed);
    const node: MindNode = {
      internalId: newId(),
      mermaidId: parsed.id,
      label: parsed.label,
      shape: parsed.shape,
      indent,
      children: [],
    };

    if (root === null) {
      root = node;
      stack.push(node);
      continue;
    }

    // Pop ancestors whose indent is ≥ current; attach to the now-top.
    while (stack.length > 0 && stack[stack.length - 1].indent >= indent) {
      stack.pop();
    }
    if (stack.length === 0) {
      // Two roots — Mermaid mindmap allows only one. Attach to the
      // existing root as a top-level child and note the deviation.
      notes.push(`multiple roots detected; attaching '${node.mermaidId}' under '${root.mermaidId}'`);
      root.children.push(node);
      stack.push(root);
      stack.push(node);
      continue;
    }
    stack[stack.length - 1].children.push(node);
    stack.push(node);
  }

  return { root, notes };
}

// ─── XML emission ───────────────────────────────────────────────────────────

const BASE_STYLE = 'whiteSpace=wrap;html=1;';

function styleFor(shape: ShapeName): string {
  // Per design §K3a mindmap row: "rectangles with `rounded=1` from
  // `general`". Every shape variant carries `rounded=1` as the family
  // baseline; the visual differentiation comes from additional
  // shape-specific attributes (and from `data-tw-shape`, which the
  // d2m converter reads to re-emit the matching Mermaid decoration).
  switch (shape) {
    case 'default':
      return `rounded=1;${BASE_STYLE}`;
    case 'round':
      return `rounded=1;arcSize=40;${BASE_STYLE}`;
    case 'circle':
      return `ellipse;rounded=1;${BASE_STYLE}`;
    case 'square':
      // The "square" Mermaid mindmap shape is a sharper-cornered
      // rectangle; we encode it as `shape=mxgraph.basic.rectangle`
      // while retaining the family `rounded=1` baseline so the
      // K3a contract is honoured. The `data-tw-shape='square'`
      // attribute disambiguates from `default` on the round trip.
      return `shape=mxgraph.basic.rectangle;rounded=1;${BASE_STYLE}`;
    case 'hex':
      return `shape=hexagon;rounded=1;${BASE_STYLE}`;
    case 'cloud':
      return `shape=cloud;rounded=1;${BASE_STYLE}`;
    case 'bang':
      return `shape=mxgraph.cisco.misc.lightning_bolt;rounded=1;${BASE_STYLE}`;
  }
}

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/\n/g, '&#10;');
}

interface Geom {
  x: number;
  y: number;
  w: number;
  h: number;
}

const NODE_W = 140;
const NODE_H = 50;
const INDENT_X = 180;
const ROW_Y = 80;

/**
 * Deterministic layout: DFS walk, every node occupies one "row". The
 * x coordinate increases with depth so the tree reads left-to-right;
 * y increases monotonically with DFS order so siblings stack
 * vertically. Layout fidelity isn't asserted by A5/A6 — we just need
 * stable, non-overlapping coordinates.
 */
function layoutTree(root: MindNode | null): Map<string, Geom> {
  const out = new Map<string, Geom>();
  if (root === null) return out;
  let row = 0;
  function place(node: MindNode, depth: number): void {
    out.set(node.internalId, {
      x: 40 + depth * INDENT_X,
      y: 40 + row * ROW_Y,
      w: NODE_W,
      h: NODE_H,
    });
    row += 1;
    for (const c of node.children) place(c, depth + 1);
  }
  place(root, 0);
  return out;
}

export function mermaidToDrawio(text: string): ConversionResult {
  const parsed = parseMermaid(text);
  const geomById = layoutTree(parsed.root);

  const cells: string[] = [];
  cells.push('<mxCell id="0" />');
  cells.push('<mxCell id="1" parent="0" />');

  function emitNode(node: MindNode, parentMxId: string): void {
    const geom = geomById.get(node.internalId);
    if (geom === undefined) return;
    const value = xmlEscape(node.label);
    const style = styleFor(node.shape);
    const idAttr = ` data-tw-id="${xmlEscape(node.mermaidId)}"`;
    const shapeAttr = ` data-tw-shape="${node.shape}"`;
    cells.push(
      `<mxCell id="${node.internalId}" value="${value}" style="${style}" vertex="1" parent="${parentMxId}"${idAttr}${shapeAttr}>` +
        `<mxGeometry x="${geom.x}" y="${geom.y}" width="${geom.w}" height="${geom.h}" as="geometry"/>` +
        `</mxCell>`,
    );
    for (const child of node.children) emitNode(child, node.internalId);
  }

  if (parsed.root !== null) emitNode(parsed.root, '1');

  // Emit tree edges parent→child. They render the tree visually in
  // drawio and are tagged so d2m drops them on the round trip.
  let nextEdgeId = 10000;
  function emitEdges(node: MindNode): void {
    for (const child of node.children) {
      const edgeId = `e${nextEdgeId++}`;
      cells.push(
        `<mxCell id="${edgeId}" style="endArrow=none;html=1;rounded=0;" edge="1" parent="1" source="${node.internalId}" target="${child.internalId}" data-tw-mindmap-edge="1">` +
          `<mxGeometry relative="1" as="geometry"/>` +
          `</mxCell>`,
      );
      emitEdges(child);
    }
  }
  if (parsed.root !== null) emitEdges(parsed.root);

  const xml =
    `<mxfile host="thousand-words">` +
    `<diagram id="mindmapDiagram" name="Mindmap">` +
    `<mxGraphModel dx="800" dy="600" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1">` +
    `<root>` +
    cells.join('') +
    `</root>` +
    `</mxGraphModel>` +
    `</diagram>` +
    `</mxfile>`;

  return { xml, notes: parsed.notes };
}
