/**
 * architecture-beta draw.io → Mermaid converter (design D7, §K3a
 * architecture-beta row).
 *
 * Walks the `<mxfile>` produced by m2d (or by the draw.io editor after
 * user edits) and reconstructs the Mermaid `architecture-beta` source.
 *
 * Strategy:
 *  1. Collect every vertex cell. Classify as `service` or `group` via
 *     `data-tw-kind` (with style-based fallback: `swimlane` → group,
 *     otherwise service).
 *  2. Reconstruct the icon name from `data-tw-icon` (preserves user's
 *     choice including unknown names), or by extracting the path
 *     `/icons/<name>.svg` from the `style` string when metadata is
 *     missing.
 *  3. Reconstruct parent-child: a service whose `parent` matches a
 *     group cell's id is `in <group-id>`. Top-level cells parent to
 *     `"1"`.
 *  4. For each edge: classify direction via `data-tw-direction` (or
 *     `endArrow=classic` for directed, otherwise undirected) and
 *     recover the side letters from `data-tw-side-from` /
 *     `data-tw-side-to` (or from the entry/exit coords as a fallback).
 *  5. Emit groups first, then services-without-group, then services
 *     with `in <group>`. Connections trail in source order (edge cell
 *     id order; m2d allocates these monotonically).
 *
 * Round-trip metadata read:
 *  - `data-tw-id`: original service/group id (else falls back to
 *    sanitised value).
 *  - `data-tw-kind`: `service` or `group`.
 *  - `data-tw-icon`: original icon name (may be unknown — re-emitted
 *    verbatim).
 *  - `data-tw-side-from` / `data-tw-side-to`: edge side letters.
 *  - `data-tw-direction`: `--` or `-->`.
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
  exitX: number | null;
  exitY: number | null;
  entryX: number | null;
  entryY: number | null;
  twId: string | null;
  twKind: string | null;
  twIcon: string | null;
  twSideFrom: string | null;
  twSideTo: string | null;
  twDirection: string | null;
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

function extractStyleNumber(style: string, key: string): number | null {
  const re = new RegExp(`${key}=([\\-0-9.]+)`);
  const m = re.exec(style);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

function readCells(xml: string): DrawioCell[] {
  const root = parseHtml(xml);
  const els = root.querySelectorAll('mxcell');
  return els.map((c) => {
    const style = c.getAttribute('style') ?? '';
    return {
      id: c.getAttribute('id') ?? '',
      value: xmlUnescape(c.getAttribute('value') ?? ''),
      style,
      vertex: c.getAttribute('vertex') === '1',
      edge: c.getAttribute('edge') === '1',
      source: c.getAttribute('source') ?? null,
      target: c.getAttribute('target') ?? null,
      parent: c.getAttribute('parent') ?? '',
      exitX: extractStyleNumber(style, 'exitX'),
      exitY: extractStyleNumber(style, 'exitY'),
      entryX: extractStyleNumber(style, 'entryX'),
      entryY: extractStyleNumber(style, 'entryY'),
      twId: c.getAttribute('data-tw-id') ?? null,
      twKind: c.getAttribute('data-tw-kind') ?? null,
      twIcon: c.getAttribute('data-tw-icon') ?? null,
      twSideFrom: c.getAttribute('data-tw-side-from') ?? null,
      twSideTo: c.getAttribute('data-tw-side-to') ?? null,
      twDirection: c.getAttribute('data-tw-direction') ?? null,
    };
  });
}

type Kind = 'service' | 'group';

function classifyKind(cell: DrawioCell): Kind {
  if (cell.twKind === 'service' || cell.twKind === 'group') return cell.twKind;
  if (cell.style.includes('swimlane')) return 'group';
  return 'service';
}

function sanitiseId(label: string, fallback: string): string {
  const cleaned = label.replace(/[^A-Za-z0-9_]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
  return cleaned.length > 0 ? cleaned : fallback;
}

/**
 * Recover the icon name. Priority: `data-tw-icon` (preserves user's
 * original choice including unknown names) → `/icons/<name>.svg`
 * pulled from the style → empty string (no icon).
 */
function iconNameFor(cell: DrawioCell): string {
  if (cell.twIcon !== null && cell.twIcon.length > 0) return cell.twIcon;
  const m = /\/icons\/([A-Za-z0-9_-]+)\.svg/.exec(cell.style);
  return m ? m[1] : '';
}

type Side = 'L' | 'R' | 'T' | 'B';

/**
 * Map a normalised (x, y) coordinate on a node's bounding box (0-1
 * range) back to a side letter. Picks the side closest to the coord.
 */
function coordToSide(x: number, y: number): Side {
  // Sides at (L: 0,0.5), (R: 1,0.5), (T: 0.5,0), (B: 0.5,1).
  const sides: Array<{ s: Side; x: number; y: number }> = [
    { s: 'L', x: 0, y: 0.5 },
    { s: 'R', x: 1, y: 0.5 },
    { s: 'T', x: 0.5, y: 0 },
    { s: 'B', x: 0.5, y: 1 },
  ];
  let best: Side = 'R';
  let bestDist = Infinity;
  for (const side of sides) {
    const d = (side.x - x) ** 2 + (side.y - y) ** 2;
    if (d < bestDist) {
      bestDist = d;
      best = side.s;
    }
  }
  return best;
}

function sideFromEdge(cell: DrawioCell, role: 'from' | 'to'): Side {
  const tw = role === 'from' ? cell.twSideFrom : cell.twSideTo;
  if (tw === 'L' || tw === 'R' || tw === 'T' || tw === 'B') return tw;
  const x = role === 'from' ? cell.exitX : cell.entryX;
  const y = role === 'from' ? cell.exitY : cell.entryY;
  if (x !== null && y !== null) return coordToSide(x, y);
  return 'R';
}

export function drawioToMermaid(xml: string, type: DiagramType): ReverseConversionResult {
  void type;
  const notes: string[] = [];
  const cells = readCells(xml);

  const vertexCells = cells.filter((c) => c.vertex);
  // Assign a Mermaid id to each vertex cell. Honour `data-tw-id` when
  // present; otherwise sanitise the value text.
  const mermaidIdByCellId = new Map<string, string>();
  for (const c of vertexCells) {
    if (c.twId !== null && c.twId.length > 0) {
      mermaidIdByCellId.set(c.id, c.twId);
    } else {
      mermaidIdByCellId.set(c.id, sanitiseId(c.value, `node_${c.id}`));
    }
  }

  // Identify group cells; they form valid parent ids.
  const groupCellIds = new Set<string>();
  for (const c of vertexCells) {
    if (classifyKind(c) === 'group') groupCellIds.add(c.id);
  }

  // Build group → label/icon and service → (label/icon, in-group).
  function decl(c: DrawioCell): string {
    const kind = classifyKind(c);
    const id = mermaidIdByCellId.get(c.id) ?? sanitiseId(c.value, `node_${c.id}`);
    const icon = iconNameFor(c);
    const label = c.value;
    const iconPart = icon.length > 0 ? `(${icon})` : '';
    const labelPart = label.length > 0 && label !== id ? `[${label}]` : '';
    if (kind === 'group') {
      return `  ${kind} ${id}${iconPart}${labelPart}`;
    }
    // Service: optional `in <group>`.
    let inPart = '';
    if (groupCellIds.has(c.parent)) {
      const groupMid = mermaidIdByCellId.get(c.parent);
      if (groupMid !== undefined) inPart = ` in ${groupMid}`;
    }
    return `  service ${id}${iconPart}${labelPart}${inPart}`;
  }

  const out: string[] = ['architecture-beta'];

  // Emit groups in source/cell order, then services (top-level first,
  // then in-group). This mirrors the m2d ordering so the canonical form
  // collapses any reshuffle into the same sorted output.
  for (const c of vertexCells) {
    if (classifyKind(c) === 'group') out.push(decl(c));
  }
  for (const c of vertexCells) {
    if (classifyKind(c) === 'service' && !groupCellIds.has(c.parent)) out.push(decl(c));
  }
  for (const c of vertexCells) {
    if (classifyKind(c) === 'service' && groupCellIds.has(c.parent)) out.push(decl(c));
  }

  // Edges → connection lines in cell-array order (preserves m2d
  // allocation order, which mirrors source order).
  const edgeCells = cells.filter((c) => c.edge);
  for (const e of edgeCells) {
    if (e.source === null || e.target === null) continue;
    const src = mermaidIdByCellId.get(e.source);
    const tgt = mermaidIdByCellId.get(e.target);
    if (src === undefined || tgt === undefined) continue;
    const sideFrom = sideFromEdge(e, 'from');
    const sideTo = sideFromEdge(e, 'to');
    // Direction: prefer `data-tw-direction` metadata; fall back to
    // `endArrow=classic` (directed) vs anything else (undirected).
    let arrow: '--' | '-->' = '--';
    if (e.twDirection === '-->' || e.twDirection === '--') {
      arrow = e.twDirection;
    } else if (/endArrow=classic/.test(e.style)) {
      arrow = '-->';
    }
    out.push(`  ${src}:${sideFrom} ${arrow} ${sideTo}:${tgt}`);
  }

  return { text: out.join('\n'), notes };
}
