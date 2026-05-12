/**
 * stateDiagram draw.io → Mermaid converter (design D7, §K3a stateDiagram-v2
 * row).
 *
 * Parses an `<mxfile>` produced by Phase 12's `mermaidToDrawio` (or by
 * the draw.io editor after user edits) and re-emits Mermaid
 * stateDiagram-v2 text.
 *
 * Strategy:
 *  - Inspect each `mxCell`. Use `data-tw-kind` to classify pseudo-states
 *    (initial/final), stereotyped nodes (choice/fork/join), and
 *    composite containers. Fall back to `style=` substring matching
 *    when the data-tw-* hint is missing (drawio editor user edits).
 *  - Composite states emit `state X { ... }` blocks; their children
 *    (states + transitions whose source/target lives inside) appear
 *    nested.
 *  - Pseudo-states are emitted as `[*]` in transitions; their
 *    individual `mxCell`s are never named.
 *  - Transitions scope themselves to the composite that contains them
 *    (drawio parents the edge to the swimlane).
 */

import { parse as parseHtml } from 'node-html-parser';
import type { DiagramType, ReverseConversionResult } from '../registry';

type NodeKind = 'state' | 'initial' | 'final' | 'choice' | 'fork' | 'join' | 'composite';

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
  twKind: string | null;
  twStereotype: string | null;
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
    twKind: c.getAttribute('data-tw-kind') ?? null,
    twStereotype: c.getAttribute('data-tw-stereotype') ?? null,
  }));
}

function classifyCell(cell: DrawioCell): NodeKind {
  if (cell.twKind) {
    switch (cell.twKind) {
      case 'state':
      case 'initial':
      case 'final':
      case 'choice':
      case 'fork':
      case 'join':
      case 'composite':
        return cell.twKind;
    }
  }
  const s = cell.style;
  if (s.includes('start1')) return 'initial';
  if (s.includes('end1')) return 'final';
  if (s.includes('decision')) return 'choice';
  if (s.includes('shape=line')) {
    // Fork/join ambiguous from style alone; default to fork for symmetry.
    return cell.twStereotype === 'join' ? 'join' : 'fork';
  }
  if (s.includes('swimlane')) return 'composite';
  return 'state';
}

interface NodeInfo {
  cellId: string;
  parentCellId: string;
  kind: NodeKind;
  /** Mermaid id for named nodes; pseudo-states track no name. */
  mermaidId: string;
  /** Children of a composite (cellIds). */
  childCellIds: string[];
}

interface EdgeInfo {
  cellId: string;
  parentCellId: string;
  sourceCellId: string;
  targetCellId: string;
  label: string;
}

export function drawioToMermaid(xml: string, type: DiagramType): ReverseConversionResult {
  void type;
  const notes: string[] = [];
  const cells = readCells(xml);

  // Build node map.
  const nodeByCellId = new Map<string, NodeInfo>();
  for (const c of cells) {
    if (!c.vertex) continue;
    // Skip the diagram-root cells (`0`, `1`) — they're not state nodes.
    if (c.id === '0' || c.id === '1') continue;
    const kind = classifyCell(c);
    const mermaidId = c.twId ?? c.value.trim();
    nodeByCellId.set(c.id, {
      cellId: c.id,
      parentCellId: c.parent,
      kind,
      mermaidId,
      childCellIds: [],
    });
  }
  // Wire up children for composite containers.
  for (const node of nodeByCellId.values()) {
    const parent = nodeByCellId.get(node.parentCellId);
    if (parent && parent.kind === 'composite') {
      parent.childCellIds.push(node.cellId);
    }
  }

  // Edges (transitions).
  const edges: EdgeInfo[] = [];
  for (const c of cells) {
    if (!c.edge) continue;
    if (c.source === null || c.target === null) {
      notes.push(`edge ${c.id} missing source/target — dropped`);
      continue;
    }
    edges.push({
      cellId: c.id,
      parentCellId: c.parent,
      sourceCellId: c.source,
      targetCellId: c.target,
      label: c.value.trim(),
    });
  }

  // Render: emit Mermaid by walking scope tree (parent='1' is top-level).
  function renderEndpoint(cellId: string): string {
    const n = nodeByCellId.get(cellId);
    if (!n) return cellId;
    if (n.kind === 'initial' || n.kind === 'final') return '[*]';
    return n.mermaidId;
  }

  function renderScope(parentCellId: string, indent: number, out: string[]): void {
    const pad = '  '.repeat(indent);
    // 1) Stereotype declarations (choice/fork/join nodes parented here).
    for (const node of nodeByCellId.values()) {
      if (node.parentCellId !== parentCellId) continue;
      if (node.kind === 'choice' || node.kind === 'fork' || node.kind === 'join') {
        out.push(`${pad}state ${node.mermaidId} <<${node.kind}>>`);
      }
    }
    // 2) Composite blocks + transitions in interleaved order. Composite
    //    blocks have their own nested scope.
    //    For composite blocks declared at this scope:
    for (const node of nodeByCellId.values()) {
      if (node.parentCellId !== parentCellId) continue;
      if (node.kind !== 'composite') continue;
      out.push(`${pad}state ${node.mermaidId} {`);
      renderScope(node.cellId, indent + 1, out);
      out.push(`${pad}}`);
    }
    // 3) Transitions whose parent equals this scope.
    for (const e of edges) {
      if (e.parentCellId !== parentCellId) continue;
      const src = renderEndpoint(e.sourceCellId);
      const tgt = renderEndpoint(e.targetCellId);
      const head = `${src} --> ${tgt}`;
      out.push(e.label.length > 0 ? `${pad}${head}: ${e.label}` : `${pad}${head}`);
    }
  }

  const lines: string[] = ['stateDiagram-v2'];
  renderScope('1', 0, lines);

  return { text: lines.join('\n'), notes };
}
