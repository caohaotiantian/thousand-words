/**
 * mindmap draw.io → Mermaid converter (design D7, §K3a mindmap row).
 *
 * Walks the `<mxfile>` produced by m2d (or by the draw.io editor after
 * user edits). The tree structure is recovered from the cell parent
 * chain: each non-root vertex's `parent` attribute points at its
 * immediate ancestor's mxCell id. The diagram root cell `1` is the
 * synthetic top-of-tree.
 *
 * Edges marked `data-tw-mindmap-edge="1"` are tree-visualisation edges
 * emitted by m2d to make the canvas render the tree visually — they
 * carry no information beyond the parent attribute, so we skip them.
 * Any edge WITHOUT that marker would be a user-drawn cross-link
 * (Mermaid mindmap doesn't support cross-links in its surface syntax),
 * so we note and drop them.
 *
 * Indentation is reconstructed by counting parent-chain depth from
 * each cell to the diagram root `1` (not including `1` itself). Depth
 * 1 = the central root node (no indent on its line beyond the
 * canonical 2 spaces). Depth 2+ = each successive nesting level.
 *
 * Shape decoration on the emitted line comes from `data-tw-shape`
 * (preferred). When the attribute is absent (drawio user pasted a
 * fresh cell from outside the m2d output) we fall back to style
 * substring matching.
 */

import { parse as parseHtml } from 'node-html-parser';
import type { DiagramType, ReverseConversionResult } from '../registry';

type ShapeName = 'default' | 'round' | 'circle' | 'square' | 'hex' | 'cloud' | 'bang';

const SHAPE_NAMES: ReadonlySet<string> = new Set<ShapeName>([
  'default',
  'round',
  'circle',
  'square',
  'hex',
  'cloud',
  'bang',
]);

function isShapeName(s: string): s is ShapeName {
  return SHAPE_NAMES.has(s);
}

interface DrawioCell {
  id: string;
  value: string;
  style: string;
  vertex: boolean;
  edge: boolean;
  source: string | null;
  target: string | null;
  parent: string;
  twId: string | null;
  twShape: string | null;
  twMindmapEdge: string | null;
}

function xmlUnescape(s: string): string {
  return s
    .replace(/&#10;/g, '\n')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function readCells(xml: string): DrawioCell[] {
  const root = parseHtml(xml);
  const els = root.querySelectorAll('mxcell');
  return els.map((c) => ({
    id: c.getAttribute('id') ?? '',
    value: xmlUnescape(c.getAttribute('value') ?? ''),
    style: c.getAttribute('style') ?? '',
    vertex: c.getAttribute('vertex') === '1',
    edge: c.getAttribute('edge') === '1',
    source: c.getAttribute('source') ?? null,
    target: c.getAttribute('target') ?? null,
    parent: c.getAttribute('parent') ?? '',
    twId: c.getAttribute('data-tw-id') ?? null,
    twShape: c.getAttribute('data-tw-shape') ?? null,
    twMindmapEdge: c.getAttribute('data-tw-mindmap-edge') ?? null,
  }));
}

function classifyShapeByStyle(style: string): ShapeName {
  if (style.includes('shape=cloud')) return 'cloud';
  if (style.includes('shape=hexagon')) return 'hex';
  if (style.includes('shape=mxgraph.cisco.misc.lightning_bolt')) return 'bang';
  if (style.includes('shape=mxgraph.basic.rectangle')) return 'square';
  if (style.includes('ellipse')) return 'circle';
  if (style.includes('arcSize')) return 'round';
  return 'default';
}

function shapeOf(cell: DrawioCell): ShapeName {
  if (cell.twShape !== null && isShapeName(cell.twShape)) return cell.twShape;
  return classifyShapeByStyle(cell.style);
}

/**
 * Render a Mermaid mindmap node line. The id is the raw Mermaid id;
 * the label is the display text. For default shape we just emit the
 * id (which equals the label). For decorated shapes we emit
 * `<id><open><label><close>`.
 */
function emitNodeLine(id: string, label: string, shape: ShapeName): string {
  switch (shape) {
    case 'default':
      // For default, id and label are the same. Emit id (so the
      // multi-word label round-trips verbatim).
      return id;
    case 'round':
      return `${id}(${label})`;
    case 'circle':
      return `${id}((${label}))`;
    case 'square':
      return `${id}[${label}]`;
    case 'hex':
      return `${id}{{${label}}}`;
    case 'cloud':
      return `${id}))${label}((`;
    case 'bang':
      return `${id})${label}(`;
  }
}

export function drawioToMermaid(xml: string, type: DiagramType): ReverseConversionResult {
  void type;
  const notes: string[] = [];
  const cells = readCells(xml);

  // Build maps for vertex traversal.
  const cellById = new Map<string, DrawioCell>();
  for (const c of cells) cellById.set(c.id, c);

  // Note any user-drawn cross-link edges (i.e. edges without the
  // mindmap-tree marker). Mermaid mindmap has no cross-link surface
  // syntax, so we drop them.
  for (const c of cells) {
    if (!c.edge) continue;
    if (c.twMindmapEdge === '1') continue;
    notes.push(`unsupported cross-link edge ${c.id} dropped (mindmap has no cross-link syntax)`);
  }

  // Compute depth of every vertex by walking the parent chain to '1'.
  function depthOf(cell: DrawioCell): number {
    let d = 0;
    let cur: DrawioCell | undefined = cell;
    while (cur && cur.parent !== '0') {
      if (cur.parent === '1') return d + 1;
      const par = cellById.get(cur.parent);
      if (!par) return d + 1; // dangling parent — treat as top-of-tree
      cur = par;
      d += 1;
      // Defensive: prevent infinite loops on malformed XML.
      if (d > 1000) return d;
    }
    return d;
  }

  // Collect mindmap vertex cells (skip diagram-root `0` and `1`).
  interface MNode {
    cellId: string;
    parentCellId: string;
    depth: number;
    mermaidId: string;
    label: string;
    shape: ShapeName;
    children: MNode[];
  }
  const nodes = new Map<string, MNode>();
  for (const c of cells) {
    if (!c.vertex) continue;
    if (c.id === '0' || c.id === '1') continue;
    const shape = shapeOf(c);
    const label = c.value;
    const mermaidId = c.twId ?? label;
    nodes.set(c.id, {
      cellId: c.id,
      parentCellId: c.parent,
      depth: depthOf(c),
      mermaidId,
      label,
      shape,
      children: [],
    });
  }

  // Wire children. The root of the mindmap is the unique vertex whose
  // parent attribute is '1'. (If there are several top-level vertices,
  // we treat the first one as the canonical root and attach the rest
  // as its siblings — but Mermaid mindmap allows only one root, so
  // this case yields a note.)
  let mindRoot: MNode | null = null;
  const extraRoots: MNode[] = [];
  for (const n of nodes.values()) {
    if (n.parentCellId === '1') {
      if (mindRoot === null) mindRoot = n;
      else extraRoots.push(n);
    } else {
      const par = nodes.get(n.parentCellId);
      if (par) par.children.push(n);
    }
  }
  if (extraRoots.length > 0) {
    notes.push(
      `mindmap has ${extraRoots.length + 1} top-level vertices; only the first is the canonical root`,
    );
    // Attach extras as children of the canonical root to preserve content.
    if (mindRoot !== null) {
      for (const r of extraRoots) mindRoot.children.push(r);
    }
  }

  // Emit. Indent = 2 * depth spaces. Children appear under their
  // parent in source order (the d2m output is NOT alphabetically
  // sorted here — the canonical-form normaliser sorts before
  // comparison).
  const out: string[] = ['mindmap'];
  function walk(node: MNode): void {
    const pad = '  '.repeat(node.depth);
    out.push(`${pad}${emitNodeLine(node.mermaidId, node.label, node.shape)}`);
    for (const c of node.children) walk(c);
  }
  if (mindRoot !== null) walk(mindRoot);

  return { text: out.join('\n'), notes };
}
