/**
 * block-beta draw.io → Mermaid converter (design D7, §K3a block-beta row).
 *
 * Walks the `<mxfile>` produced by m2d (or by the draw.io editor after
 * user edits) and reconstructs the Mermaid `block-beta` source.
 *
 * Strategy:
 *  1. Read the `<!-- tw:block-columns=N -->` marker to recover the
 *     top-level `columns N` directive.
 *  2. Collect every vertex cell. Classify as `block`, `nested-container`,
 *     or `space` via `data-tw-block-kind` (with style-based fallbacks
 *     for cells the user added in drawio without our metadata).
 *  3. Reconstruct the parent-child tree: a cell whose `parent` matches a
 *     nested-container cell's id is a child of that container. Cells
 *     parented to `"1"` are top-level.
 *  4. For each scope (top-level + each container), sort cells by
 *     `data-tw-row-idx`, then by `data-tw-col-idx`. Group consecutive
 *     cells with the same row index into one source line. Containers
 *     get their own row(s) — they emit `block:id ... end` blocks with
 *     their children recursively reconstructed.
 *  5. Re-emit arrow lines for every edge, source-order preserved by
 *     edge cell-id ordering (m2d allocates edge ids monotonically).
 *
 * Round-trip metadata read:
 *  - `data-tw-id`: original block id; used as the surface identifier.
 *  - `data-tw-colspan`: column span (default 1).
 *  - `data-tw-block-kind`: `block` (regular) vs `nested-container`.
 *  - `data-tw-row-idx` / `data-tw-col-idx`: position metadata (authoritative).
 *  - `data-tw-explicit-label`: when `"1"`, emit `id["label"]` surface form.
 *
 * Fallback (cell lacks our metadata, e.g. user added a fresh shape):
 *  - kind ← swimlane-style → `nested-container`, otherwise `block`.
 *  - id ← `value` text (sanitised to ID syntax: alnum + underscore).
 *  - colspan ← inferred from geometry width / base-cell-width (rounded).
 *  - row/col idx ← inferred from Y/X coordinates.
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
  x: number;
  y: number;
  w: number;
  h: number;
  twId: string | null;
  twColspan: string | null;
  twBlockKind: string | null;
  twRowIdx: string | null;
  twColIdx: string | null;
  twExplicitLabel: string | null;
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
  return els.map((c) => {
    const geom = c.querySelector('mxgeometry');
    return {
      id: c.getAttribute('id') ?? '',
      value: xmlUnescape(c.getAttribute('value') ?? ''),
      style: c.getAttribute('style') ?? '',
      vertex: c.getAttribute('vertex') === '1',
      edge: c.getAttribute('edge') === '1',
      source: c.getAttribute('source') ?? null,
      target: c.getAttribute('target') ?? null,
      parent: c.getAttribute('parent') ?? '',
      x: Number(geom?.getAttribute('x') ?? '0'),
      y: Number(geom?.getAttribute('y') ?? '0'),
      w: Number(geom?.getAttribute('width') ?? '0'),
      h: Number(geom?.getAttribute('height') ?? '0'),
      twId: c.getAttribute('data-tw-id') ?? null,
      twColspan: c.getAttribute('data-tw-colspan') ?? null,
      twBlockKind: c.getAttribute('data-tw-block-kind') ?? null,
      twRowIdx: c.getAttribute('data-tw-row-idx') ?? null,
      twColIdx: c.getAttribute('data-tw-col-idx') ?? null,
      twExplicitLabel: c.getAttribute('data-tw-explicit-label') ?? null,
    };
  });
}

function readColumns(xml: string): number | null {
  const m = /tw:block-columns=(\d+)/.exec(xml);
  return m ? Number(m[1]) : null;
}

type BlockKind = 'block' | 'nested-container' | 'space';

function classifyKind(cell: DrawioCell): BlockKind {
  if (cell.twBlockKind === 'block' || cell.twBlockKind === 'nested-container') {
    return cell.twBlockKind;
  }
  if (cell.style.includes('swimlane')) return 'nested-container';
  return 'block';
}

function sanitiseId(label: string, fallback: string): string {
  const cleaned = label.replace(/[^A-Za-z0-9_]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '');
  return cleaned.length > 0 ? cleaned : fallback;
}

function colspanOf(cell: DrawioCell): number {
  if (cell.twColspan !== null) {
    const n = Number(cell.twColspan);
    if (Number.isFinite(n) && n >= 1) return n;
  }
  // Fallback: infer from geometry width. Base cell width is 120 (see
  // m2d.ts CELL_W); round to nearest positive integer.
  const inferred = Math.round(cell.w / 120);
  return inferred >= 1 ? inferred : 1;
}

export function drawioToMermaid(xml: string, type: DiagramType): ReverseConversionResult {
  void type;
  const notes: string[] = [];
  const cells = readCells(xml);
  const columns = readColumns(xml);

  // Build parent → children map for vertex cells.
  const vertexCells = cells.filter((c) => c.vertex);
  // Auto-assign synthetic ids for any cell lacking `data-tw-id`. We
  // namespace them by cell.id so multiple fresh cells get distinct ids.
  const idByCellId = new Map<string, string>();
  for (const c of vertexCells) {
    if (c.twId !== null && c.twId.length > 0) {
      idByCellId.set(c.id, c.twId);
    } else {
      idByCellId.set(c.id, sanitiseId(c.value, `block_${c.id}`));
    }
  }
  // Identify nested-container cells; they form valid parent ids.
  const containerCellIds = new Set<string>();
  for (const c of vertexCells) {
    if (classifyKind(c) === 'nested-container') containerCellIds.add(c.id);
  }

  // Group cells by their parent.
  const childrenByParent = new Map<string, DrawioCell[]>();
  for (const c of vertexCells) {
    const parentKey = containerCellIds.has(c.parent) ? c.parent : 'TOP';
    const list = childrenByParent.get(parentKey) ?? [];
    list.push(c);
    childrenByParent.set(parentKey, list);
  }

  // Sort each parent's children by (rowIdx, colIdx) — falling back to
  // (y, x) when metadata is missing.
  function sortKey(c: DrawioCell): { row: number; col: number } {
    const row = c.twRowIdx !== null ? Number(c.twRowIdx) : c.y;
    const col = c.twColIdx !== null ? Number(c.twColIdx) : c.x;
    return { row, col };
  }
  for (const list of childrenByParent.values()) {
    list.sort((a, b) => {
      const ka = sortKey(a);
      const kb = sortKey(b);
      if (ka.row !== kb.row) return ka.row - kb.row;
      return ka.col - kb.col;
    });
  }

  // Emit a scope's blocks as Mermaid lines.
  function emitScope(scopeCells: DrawioCell[], indent: string, out: string[]): void {
    // Group by rowIdx.
    type Row = { rowIdx: number; cells: DrawioCell[] };
    const rows: Row[] = [];
    for (const c of scopeCells) {
      const r = sortKey(c).row;
      const existing = rows.find((row) => row.rowIdx === r);
      if (existing) {
        existing.cells.push(c);
      } else {
        rows.push({ rowIdx: r, cells: [c] });
      }
    }
    // Each row emits its blocks in column order.
    for (const row of rows) {
      // Determine whether the row is a "container-only" row (a row that
      // contains exactly one nested-container — emit it as a block:id
      // … end block on its own).
      const containers = row.cells.filter((c) => classifyKind(c) === 'nested-container');
      const regulars = row.cells.filter((c) => classifyKind(c) !== 'nested-container');
      if (containers.length > 0 && regulars.length === 0) {
        // Emit each container block.
        for (const cc of containers) {
          const id = idByCellId.get(cc.id) ?? `block_${cc.id}`;
          out.push(`${indent}block:${id}`);
          const children = childrenByParent.get(cc.id) ?? [];
          emitScope(children, indent + '  ', out);
          out.push(`${indent}end`);
        }
        continue;
      }
      // Mixed or pure-block row: emit blocks in column order as a
      // space-separated line. Containers in a mixed row are still
      // emitted as block:id ... end on their own lines AFTER the row
      // (this is best-effort; the fixtures don't exercise mixed rows).
      const parts: string[] = [];
      for (const cc of row.cells) {
        const kind = classifyKind(cc);
        if (kind === 'nested-container') {
          // Emit the container as a separate stanza after the row text.
          continue;
        }
        const id = idByCellId.get(cc.id) ?? `block_${cc.id}`;
        const span = colspanOf(cc);
        const explicit = cc.twExplicitLabel === '1';
        const labelText = cc.value;
        let token = id;
        if (explicit && labelText !== id) {
          token = `${id}["${labelText}"]`;
        } else if (!explicit && labelText !== id && labelText.length > 0 && labelText !== id) {
          // Label differs from id but wasn't explicit — emit as quoted
          // label so the round-trip is lossless.
          token = `${id}["${labelText}"]`;
        }
        if (span > 1) token = `${token}:${span}`;
        parts.push(token);
      }
      if (parts.length > 0) {
        out.push(`${indent}${parts.join(' ')}`);
      }
      for (const cc of containers) {
        const id = idByCellId.get(cc.id) ?? `block_${cc.id}`;
        out.push(`${indent}block:${id}`);
        const children = childrenByParent.get(cc.id) ?? [];
        emitScope(children, indent + '  ', out);
        out.push(`${indent}end`);
      }
    }
  }

  const out: string[] = ['block-beta'];
  if (columns !== null) {
    out.push(`  columns ${columns}`);
  }
  const topCells = childrenByParent.get('TOP') ?? [];
  emitScope(topCells, '  ', out);

  // Edges → arrow lines. Iterate in cell-array order so source order
  // is preserved (m2d emits edges after vertices in arrow declaration
  // order).
  const edgeCells = cells.filter((c) => c.edge);
  for (const e of edgeCells) {
    if (e.source === null || e.target === null) continue;
    const src = idByCellId.get(e.source);
    const tgt = idByCellId.get(e.target);
    if (src === undefined || tgt === undefined) continue;
    if (e.value.length > 0) {
      out.push(`  ${src} -->|${e.value}| ${tgt}`);
    } else {
      out.push(`  ${src} --> ${tgt}`);
    }
  }

  return { text: out.join('\n'), notes };
}
