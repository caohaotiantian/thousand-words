/**
 * sequenceDiagram draw.io → Mermaid converter (design D7, §K3a
 * sequenceDiagram row).
 *
 * Parses an `<mxfile>` produced by Phase 10's `mermaidToDrawio` (or
 * by the draw.io editor after user edits) and re-emits Mermaid
 * sequenceDiagram text.
 *
 * Strategy:
 *  - Lifeline cells (`shape=umlLifeline`) → `participant`/`actor`
 *    declarations. The original identifier is preserved on
 *    `data-tw-id`; the value attribute is the display label.
 *    Actor flag comes from `data-tw-actor="1"`.
 *  - Edges → messages. Arrow style classified from the edge `style`
 *    string (`endArrow=classic` ⇒ `->>`, `endArrow=open;dashed=1` ⇒
 *    `-->>`, `endArrow=open` alone ⇒ `->`, `dashed=1` alone ⇒
 *    `-->>` as a fallback).
 *  - Note cells (`shape=note`) → `Note over|left of|right of`
 *    declarations. Position read from `data-tw-note-pos`;
 *    participant references from `data-tw-note-parts`.
 *  - Block swimlanes (`data-tw-block-kind` present) → `loop`/`alt`/
 *    `opt`/`par`/`critical`/`break`/`rect` containers. The title
 *    portion of the swimlane value is the original block-header
 *    text. `alt` blocks carry `data-tw-else` with the else-clause
 *    title (or empty); the split point is marked by an invisible
 *    child cell with `data-tw-else-title`.
 *  - Ordering: top-level rows (messages/notes/blocks under cell `1`)
 *    are interleaved by their `y` coordinate (edges expose `data-tw-y`,
 *    notes expose their `mxGeometry.y`, swimlanes expose their
 *    `mxGeometry.y`). Rows inside a block are likewise sorted by
 *    their `y` within that block.
 *  - activate / deactivate are not emitted — m2d drops them into the
 *    `notes[]` channel only. Canonical-form treats activate/deactivate
 *    as non-structural and round-trip holds.
 */

import { parse as parseHtml } from 'node-html-parser';
import type { DiagramType, ReverseConversionResult } from '../registry';

interface DrawioCell {
  id: string;
  value: string;
  style: string;
  vertex: boolean;
  edge: boolean;
  source: string | null;
  target: string | null;
  parent: string;
  /** mxGeometry attributes from the immediate child element. */
  geomX: number;
  geomY: number;
  geomW: number;
  geomH: number;
  /** Custom data-tw attributes used for round-trip metadata. */
  twActor: boolean;
  twId: string | null;
  twNotePos: 'over' | 'left' | 'right' | null;
  twNoteParts: string | null;
  twBlockKind: string | null;
  twElseTitle: string | null;
  twElseMarker: string | null;
  twY: number | null;
}

type ArrowKind = 'sync-solid' | 'sync-open' | 'async-dashed' | 'async-open';

function classifyArrow(style: string): ArrowKind {
  const hasDashed = style.includes('dashed=1');
  const hasOpen = style.includes('endArrow=open');
  const hasClassic = style.includes('endArrow=classic');
  if (hasOpen && hasDashed) return 'async-dashed';
  if (hasDashed) return 'async-dashed';
  if (hasClassic) return 'sync-solid';
  if (hasOpen) return 'sync-open';
  // Default to sync-solid if style is missing markers.
  return 'sync-solid';
}

function arrowToken(kind: ArrowKind): string {
  switch (kind) {
    case 'sync-solid':
      return '->>';
    case 'async-dashed':
      return '-->>';
    case 'sync-open':
      return '->';
    case 'async-open':
      return '-->';
  }
}

function isLifeline(style: string): boolean {
  return style.includes('umlLifeline');
}

function isNote(style: string): boolean {
  return style.includes('shape=note');
}

function xmlUnescape(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function readCells(xml: string): DrawioCell[] {
  const root = parseHtml(xml);
  const els = root.querySelectorAll('mxcell');
  return els.map((c) => {
    const geomEl = c.querySelector('mxgeometry');
    const numOr = (attr: string, fallback: number): number => {
      const v = geomEl?.getAttribute(attr);
      if (v === undefined || v === null) return fallback;
      const n = Number(v);
      return Number.isFinite(n) ? n : fallback;
    };
    const twYAttr = c.getAttribute('data-tw-y');
    const twY = twYAttr === undefined || twYAttr === null ? null : Number(twYAttr);
    const twNotePosRaw = c.getAttribute('data-tw-note-pos') ?? null;
    let twNotePos: 'over' | 'left' | 'right' | null = null;
    if (twNotePosRaw === 'over' || twNotePosRaw === 'left' || twNotePosRaw === 'right') {
      twNotePos = twNotePosRaw;
    }
    return {
      id: c.getAttribute('id') ?? '',
      value: xmlUnescape(c.getAttribute('value') ?? ''),
      style: c.getAttribute('style') ?? '',
      vertex: c.getAttribute('vertex') === '1',
      edge: c.getAttribute('edge') === '1',
      source: c.getAttribute('source') ?? null,
      target: c.getAttribute('target') ?? null,
      parent: c.getAttribute('parent') ?? '',
      geomX: numOr('x', 0),
      geomY: numOr('y', 0),
      geomW: numOr('width', 0),
      geomH: numOr('height', 0),
      twActor: c.getAttribute('data-tw-actor') === '1',
      twId: c.getAttribute('data-tw-id') ?? null,
      twNotePos,
      twNoteParts: c.getAttribute('data-tw-note-parts') ?? null,
      twBlockKind: c.getAttribute('data-tw-block-kind') ?? null,
      twElseTitle: c.getAttribute('data-tw-else') ?? null,
      twElseMarker: c.getAttribute('data-tw-else-title') ?? null,
      twY: twY !== null && Number.isFinite(twY) ? twY : null,
    };
  });
}

/** Y used for ordering a cell — prefers `data-tw-y` (for edges, which
 * have no geometric y), then `mxGeometry.y`, then 0. */
function orderingY(cell: DrawioCell): number {
  if (cell.twY !== null) return cell.twY;
  return cell.geomY;
}

export function drawioToMermaid(xml: string, type: DiagramType): ReverseConversionResult {
  void type;
  const notes: string[] = [];
  const cells = readCells(xml);

  // Partition by role.
  const lifelines = cells.filter((c) => c.vertex && isLifeline(c.style));
  const noteCells = cells.filter((c) => c.vertex && isNote(c.style));
  const blockCells = cells.filter((c) => c.vertex && c.twBlockKind !== null);
  const elseMarkers = cells.filter((c) => c.vertex && c.twElseMarker !== null);
  const edges = cells.filter((c) => c.edge);

  // Map lifeline drawio cell id → original Mermaid id (`data-tw-id`)
  // and label.
  const lifelineMermaidId = new Map<string, string>();
  const lifelineLabel = new Map<string, string>();
  const lifelineIsActor = new Map<string, boolean>();
  for (const lf of lifelines) {
    const mid = lf.twId ?? lf.value ?? lf.id;
    lifelineMermaidId.set(lf.id, mid);
    lifelineLabel.set(lf.id, lf.value);
    lifelineIsActor.set(lf.id, lf.twActor);
  }

  // Order lifelines by their x coordinate (mirrors declaration order
  // since m2d lays them out left-to-right in declaration order).
  const orderedLifelines = [...lifelines].sort((a, b) => a.geomX - b.geomX);

  // Build child lists keyed by parent drawio cell id, including blocks
  // (which appear as children of `1` for top-level blocks, or of a
  // wrapping block for nested ones), notes, edges, and else markers.
  type Row =
    | { kind: 'message'; cell: DrawioCell }
    | { kind: 'note'; cell: DrawioCell }
    | { kind: 'block'; cell: DrawioCell }
    | { kind: 'else'; cell: DrawioCell };
  const childrenOf = new Map<string, Row[]>();
  const pushRow = (parentId: string, row: Row): void => {
    const arr = childrenOf.get(parentId) ?? [];
    arr.push(row);
    childrenOf.set(parentId, arr);
  };
  for (const e of edges) pushRow(e.parent, { kind: 'message', cell: e });
  for (const n of noteCells) pushRow(n.parent, { kind: 'note', cell: n });
  for (const b of blockCells) pushRow(b.parent, { kind: 'block', cell: b });
  for (const m of elseMarkers) pushRow(m.parent, { kind: 'else', cell: m });

  // Emit lines.
  const lines: string[] = ['sequenceDiagram'];

  // Participant declarations in declaration order.
  for (const lf of orderedLifelines) {
    const mid = lifelineMermaidId.get(lf.id) ?? lf.value;
    const label = lifelineLabel.get(lf.id) ?? mid;
    const keyword = lifelineIsActor.get(lf.id) ? 'actor' : 'participant';
    if (label === mid) {
      lines.push(`${keyword} ${mid}`);
    } else {
      lines.push(`${keyword} ${mid} as ${label}`);
    }
  }

  function emitMessage(cell: DrawioCell): void {
    if (cell.source === null || cell.target === null) {
      notes.push(`edge ${cell.id} missing source/target — dropped`);
      return;
    }
    const src = lifelineMermaidId.get(cell.source);
    const tgt = lifelineMermaidId.get(cell.target);
    if (!src || !tgt) {
      notes.push(`edge ${cell.id} references missing lifeline — dropped`);
      return;
    }
    const arrow = arrowToken(classifyArrow(cell.style));
    const labelPart = cell.value === '' ? '' : `: ${cell.value}`;
    lines.push(`${src}${arrow}${tgt}${labelPart}`);
  }

  function emitNote(cell: DrawioCell): void {
    const pos = cell.twNotePos ?? 'over';
    const parts = cell.twNoteParts ?? '';
    const posStr = pos === 'over' ? 'over' : pos === 'left' ? 'left of' : 'right of';
    lines.push(`Note ${posStr} ${parts}: ${cell.value}`);
  }

  function emitBlock(block: DrawioCell): void {
    const kind = block.twBlockKind ?? 'loop';
    // The swimlane value is "kind title"; recover the title by stripping
    // the prefix.
    let title = block.value;
    if (title.startsWith(`${kind} `)) title = title.slice(kind.length + 1);
    else if (title === kind) title = '';
    if (title.length > 0) lines.push(`${kind} ${title}`);
    else lines.push(kind);
    emitChildren(block.id);
    lines.push('end');
  }

  function emitChildren(parentId: string): void {
    const rows = childrenOf.get(parentId) ?? [];
    // Sort by ordering Y.
    const sorted = [...rows].sort((a, b) => orderingY(a.cell) - orderingY(b.cell));
    for (const row of sorted) {
      switch (row.kind) {
        case 'message':
          emitMessage(row.cell);
          break;
        case 'note':
          emitNote(row.cell);
          break;
        case 'block':
          emitBlock(row.cell);
          break;
        case 'else': {
          const title = row.cell.twElseMarker ?? '';
          if (title.length > 0) lines.push(`else ${title}`);
          else lines.push('else');
          break;
        }
      }
    }
  }

  // Top-level rows live under cell id "1".
  emitChildren('1');

  return { text: lines.join('\n'), notes };
}
