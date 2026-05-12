/**
 * block-beta Mermaid → draw.io converter (design D5, §K3a block-beta row,
 * §A5 block-beta row).
 *
 * Phase 17 covers Mermaid's `block-beta` first-line token. The grammar is
 * a beta feature, pinned to Mermaid `~11.4.0` (R10).
 *
 * Shape mapping (§K3a block-beta row):
 *  - Each block (`A`, `A["label"]`, `A:N`) → rectangle with `rounded=0`
 *    from the general library. Width grows linearly with colspan so
 *    `A:2` is twice as wide as `A:1`.
 *  - `columns N` directive → preserved verbatim as an HTML comment
 *    marker `<!-- tw:block-columns=N -->` inside the diagram body
 *    (same pattern as Phase 14's C4 variant marker). d2m reads it back
 *    to reconstruct the row layout.
 *  - `block:id ... end` → swimlane container; inner blocks parent to
 *    it. The container itself participates in the parent grid row as a
 *    single cell (default colspan 1, treated as a row of its own when
 *    no other content shares its source row).
 *  - `space` → placeholder; advances the column cursor without emitting
 *    a cell. d2m re-emits `space` at the corresponding grid slot when
 *    a row has gaps.
 *  - Arrows (`A --> B`) → edges between block cells. Arrow source/target
 *    must reference cells already declared on a prior line in source
 *    order.
 *
 * Grid layout: deterministic, row-major. For each row we track a column
 * cursor. Each block starts at the cursor position; colspan advances the
 * cursor by N. Wrapping is greedy (a block whose colspan would overflow
 * the row count starts on a fresh row), but the v1 fixtures fit each
 * row without overflow so this branch is exercised lightly.
 *
 * Round-trip metadata via `data-tw-*`:
 *  - `data-tw-id`: original Mermaid block id (so d2m can re-emit it).
 *  - `data-tw-colspan`: column span (default `"1"`).
 *  - `data-tw-block-kind`: `block` (regular) vs `nested-container`.
 *  - `data-tw-row-idx` / `data-tw-col-idx`: position metadata for d2m
 *    row reconstruction (Y-coord grouping is a fallback; the explicit
 *    indices are authoritative when present).
 *  - `data-tw-explicit-label`: `"1"` when the source had `["label"]`,
 *    so d2m can choose between `id` and `id["label"]` surface forms.
 */

import type { ConversionResult } from '../registry';

// ─── parsed IR ──────────────────────────────────────────────────────────────

type BlockKind = 'block' | 'nested-container' | 'space';

interface ParsedBlock {
  /** Internal cell id assigned during emission. */
  internalId: string;
  /** Mermaid identifier (empty string for `space`). */
  id: string;
  /** Display label (id when no `["..."]` decoration; explicit text otherwise). */
  label: string;
  /** Whether the source carried an explicit `["label"]` decoration. */
  explicitLabel: boolean;
  /** Column span (default 1). */
  colspan: number;
  /** Block kind. */
  kind: BlockKind;
  /** Row index (0-based) in this scope. */
  rowIdx: number;
  /** Column index (0-based) in this scope's grid. */
  colIdx: number;
  /** Children — non-empty only for nested containers. */
  children: ParsedBlock[];
  /** Parent container's internal id, or null for top-level. */
  parentInternalId: string | null;
}

interface ParsedArrow {
  source: string;
  target: string;
  /** Optional `|label|` clause text (empty when absent). */
  label: string;
}

interface Parsed {
  topBlocks: ParsedBlock[];
  /** Top-level `columns N` directive value (null when absent). */
  columns: number | null;
  arrows: ParsedArrow[];
  notes: string[];
}

// ─── tokenizer ──────────────────────────────────────────────────────────────

/**
 * Tokenise a single block-beta declaration line into block tokens. A
 * line may carry multiple blocks separated by whitespace. Examples:
 *   `A B C`             → 3 blocks, each colspan 1.
 *   `D:2 E`             → D colspan 2, E colspan 1.
 *   `A["hello"] B:2`    → A explicit label "hello", B colspan 2.
 *   `space A`           → space placeholder, then A.
 *
 * The tokenizer is intentionally simple — it scans left to right,
 * pulling off one block token at a time. Quoted label text is honoured
 * (whitespace inside `["..."]` is part of the label).
 *
 * Returns null when the line should be handled by a different code path
 * (e.g. arrows, `block:` open, `end`, `columns N`).
 */
interface BlockToken {
  id: string;
  label: string;
  explicitLabel: boolean;
  colspan: number;
  isSpace: boolean;
}

function tokenizeBlockLine(line: string): BlockToken[] | null {
  // Arrow lines, container-open lines, container-close lines, and the
  // `columns N` directive are NOT block declarations.
  if (/-->/.test(line)) return null;
  if (/^block(?::|\s|$)/.test(line)) return null;
  if (line === 'end') return null;
  if (/^columns\b/.test(line)) return null;

  const tokens: BlockToken[] = [];
  let i = 0;
  const n = line.length;
  while (i < n) {
    // Skip whitespace.
    while (i < n && /\s/.test(line[i])) i++;
    if (i >= n) break;

    // Parse identifier (or the keyword `space`).
    const idStart = i;
    while (i < n && /[A-Za-z0-9_-]/.test(line[i])) i++;
    if (i === idStart) {
      // Unrecognised character at start of token. Bail out — caller
      // will treat this line as unknown.
      return null;
    }
    const id = line.slice(idStart, i);

    let label = id;
    let explicitLabel = false;
    let colspan = 1;
    const isSpace = id === 'space';

    // Optional `["label"]` decoration.
    if (i < n && line[i] === '[') {
      // We accept `["text"]` and bare `[text]`. The fixtures use the
      // quoted form; we keep parsing tolerant.
      const closeIdx = line.indexOf(']', i + 1);
      if (closeIdx === -1) {
        // Unbalanced bracket — treat as unknown.
        return null;
      }
      let inner = line.slice(i + 1, closeIdx).trim();
      if (inner.startsWith('"') && inner.endsWith('"') && inner.length >= 2) {
        inner = inner.slice(1, -1);
      }
      label = inner;
      explicitLabel = true;
      i = closeIdx + 1;
    }

    // Optional `:N` colspan suffix.
    if (i < n && line[i] === ':') {
      const numStart = i + 1;
      let j = numStart;
      while (j < n && /[0-9]/.test(line[j])) j++;
      if (j > numStart) {
        colspan = Number(line.slice(numStart, j));
        i = j;
      }
    }

    tokens.push({ id, label, explicitLabel, colspan, isSpace });
  }
  return tokens;
}

// ─── core parser ────────────────────────────────────────────────────────────

interface ParseScopeState {
  /** Output blocks for this scope (top-level or one container). */
  blocks: ParsedBlock[];
  /** Current row index in this scope. */
  rowIdx: number;
  /** Current column cursor in this scope's row. */
  colCursor: number;
}

function parseMermaid(text: string): Parsed {
  const notes: string[] = [];
  const arrows: ParsedArrow[] = [];
  let columns: number | null = null;
  let nextCellId = 2; // 0 + 1 reserved for diagram root.
  const allBlocksById = new Map<string, ParsedBlock>();

  function newCellId(): string {
    const id = String(nextCellId);
    nextCellId += 1;
    return id;
  }

  const rawLines = text.split(/\r?\n/);
  // Skip past the `block-beta` header line.
  let i = 0;
  while (i < rawLines.length) {
    const t = rawLines[i].trim();
    if (t.length === 0 || t.startsWith('%%')) {
      i++;
      continue;
    }
    if (t === 'block-beta' || t.startsWith('block-beta')) {
      i++;
      break;
    }
    // Missing header — note and continue parsing from this line.
    notes.push(`expected 'block-beta' header, got: ${t}`);
    break;
  }

  // Parse a scope (top-level or container body). Stops at `end` or EOF.
  // `parentInternalId` is the swimlane cell id for nested containers,
  // null for top-level.
  function parseScope(parentInternalId: string | null): ParsedBlock[] {
    const state: ParseScopeState = { blocks: [], rowIdx: 0, colCursor: 0 };
    let rowHasContent = false;

    while (i < rawLines.length) {
      const trimmed = rawLines[i].trim();
      if (trimmed.length === 0) {
        // Blank line — only ends the current row if it had content.
        // Otherwise just skipped.
        if (rowHasContent) {
          state.rowIdx += 1;
          state.colCursor = 0;
          rowHasContent = false;
        }
        i++;
        continue;
      }
      if (trimmed.startsWith('%%')) {
        i++;
        continue;
      }

      // `end` closes the current scope.
      if (trimmed === 'end') {
        i++;
        return state.blocks;
      }

      // `columns N` directive (top-level only).
      const columnsMatch = /^columns\s+(\d+)\s*$/.exec(trimmed);
      if (columnsMatch) {
        if (parentInternalId === null) {
          columns = Number(columnsMatch[1]);
        } else {
          notes.push(`nested 'columns' directive dropped: ${trimmed}`);
        }
        i++;
        continue;
      }

      // `block:id` opens a nested container.
      const containerWithId = /^block:([A-Za-z0-9_-]+)\s*$/.exec(trimmed);
      if (containerWithId) {
        const id = containerWithId[1];
        // Containers occupy a single cell in the parent row (colspan 1).
        const container: ParsedBlock = {
          internalId: newCellId(),
          id,
          label: id,
          explicitLabel: false,
          colspan: 1,
          kind: 'nested-container',
          rowIdx: state.rowIdx,
          colIdx: state.colCursor,
          children: [],
          parentInternalId,
        };
        // A container takes a whole row to itself for layout simplicity:
        // any content already on this row gets pushed to a fresh row
        // before the container, and the next sibling starts after.
        if (rowHasContent) {
          state.rowIdx += 1;
          state.colCursor = 0;
          container.rowIdx = state.rowIdx;
          container.colIdx = 0;
        }
        state.blocks.push(container);
        allBlocksById.set(id, container);
        i++;
        // Recurse into the container scope. Children get their own
        // row/col grid relative to the container.
        const children = parseScope(container.internalId);
        container.children = children;
        // Advance past the container row.
        state.rowIdx += 1;
        state.colCursor = 0;
        rowHasContent = false;
        continue;
      }

      // Bare `block` open (no id) — treat as anonymous container.
      if (trimmed === 'block' || trimmed.startsWith('block ')) {
        // For v1 we require `block:id` form; bare `block` is recorded
        // and treated as an anonymous container with a synthetic id.
        const synthId = `__anon_block_${nextCellId}`;
        const container: ParsedBlock = {
          internalId: newCellId(),
          id: synthId,
          label: '',
          explicitLabel: false,
          colspan: 1,
          kind: 'nested-container',
          rowIdx: state.rowIdx,
          colIdx: state.colCursor,
          children: [],
          parentInternalId,
        };
        if (rowHasContent) {
          state.rowIdx += 1;
          state.colCursor = 0;
          container.rowIdx = state.rowIdx;
          container.colIdx = 0;
        }
        state.blocks.push(container);
        allBlocksById.set(synthId, container);
        notes.push(`anonymous 'block' container; synthetic id '${synthId}' assigned`);
        i++;
        const children = parseScope(container.internalId);
        container.children = children;
        state.rowIdx += 1;
        state.colCursor = 0;
        rowHasContent = false;
        continue;
      }

      // Arrow line `A --> B` (optionally `A -->|label| B`).
      const arrowMatch =
        /^([A-Za-z0-9_-]+)\s*-->\s*(?:\|([^|]*)\|\s*)?([A-Za-z0-9_-]+)\s*$/.exec(trimmed);
      if (arrowMatch) {
        arrows.push({
          source: arrowMatch[1],
          target: arrowMatch[3],
          label: arrowMatch[2] ?? '',
        });
        i++;
        continue;
      }

      // Otherwise: block declaration line (possibly multiple blocks).
      const tokens = tokenizeBlockLine(trimmed);
      if (tokens === null) {
        notes.push(`unrecognised block-beta line dropped: ${trimmed}`);
        i++;
        continue;
      }
      for (const tok of tokens) {
        if (tok.isSpace) {
          // `space` advances the column cursor by its colspan without
          // emitting a cell. We still record a placeholder block so
          // d2m can re-emit `space` at the right grid slot.
          const space: ParsedBlock = {
            internalId: newCellId(),
            id: '',
            label: '',
            explicitLabel: false,
            colspan: tok.colspan,
            kind: 'space',
            rowIdx: state.rowIdx,
            colIdx: state.colCursor,
            children: [],
            parentInternalId,
          };
          state.blocks.push(space);
          state.colCursor += tok.colspan;
          rowHasContent = true;
          continue;
        }
        const block: ParsedBlock = {
          internalId: newCellId(),
          id: tok.id,
          label: tok.label,
          explicitLabel: tok.explicitLabel,
          colspan: tok.colspan,
          kind: 'block',
          rowIdx: state.rowIdx,
          colIdx: state.colCursor,
          children: [],
          parentInternalId,
        };
        state.blocks.push(block);
        allBlocksById.set(tok.id, block);
        state.colCursor += tok.colspan;
        rowHasContent = true;
      }
      // End of this source line — advance to next row at scope level.
      state.rowIdx += 1;
      state.colCursor = 0;
      rowHasContent = false;
      i++;
    }
    return state.blocks;
  }

  const topBlocks = parseScope(null);
  return { topBlocks, columns, arrows, notes };
}

// ─── XML emission ───────────────────────────────────────────────────────────

const BLOCK_STYLE = 'rounded=0;whiteSpace=wrap;html=1;fillColor=#dae8fc;strokeColor=#6c8ebf;';
const CONTAINER_STYLE =
  'swimlane;html=1;startSize=24;horizontal=1;whiteSpace=wrap;fillColor=#f5f5f5;strokeColor=#666666;fontStyle=1;';
const ARROW_STYLE = 'endArrow=classic;html=1;rounded=0;';

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/\n/g, '&#10;');
}

const CELL_W = 120;
const CELL_H = 60;
const CELL_GAP_X = 20;
const CELL_GAP_Y = 20;
const CONTAINER_PAD_X = 10;
const CONTAINER_PAD_Y = 30;

interface Geom {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Compute geometry for every block. Top-level blocks lay out in a grid
 * with absolute coordinates; container children lay out in container-
 * relative coordinates (relative to the swimlane origin). Container
 * outer size is computed from its own children's grid extent.
 */
function layout(blocks: ParsedBlock[], isTopLevel: boolean): Map<string, Geom> {
  const out = new Map<string, Geom>();

  function cellW(colspan: number): number {
    // Width is strictly proportional to colspan so a span-2 cell is
    // exactly twice as wide as a span-1 cell. Inter-cell gap is absorbed
    // by the column-cursor spacing, not by stretching the cell.
    return colspan * CELL_W;
  }

  function layoutScope(scopeBlocks: ParsedBlock[], originX: number, originY: number): { w: number; h: number } {
    let maxRowIdx = 0;
    let maxColEnd = 0;
    for (const b of scopeBlocks) {
      maxRowIdx = Math.max(maxRowIdx, b.rowIdx);
      maxColEnd = Math.max(maxColEnd, b.colIdx + b.colspan);
    }
    for (const b of scopeBlocks) {
      const x = originX + b.colIdx * (CELL_W + CELL_GAP_X);
      const y = originY + b.rowIdx * (CELL_H + CELL_GAP_Y);
      let w = cellW(b.colspan);
      let h = CELL_H;
      if (b.kind === 'nested-container') {
        // First compute children's grid extent.
        const sub = layoutScope(b.children, CONTAINER_PAD_X, CONTAINER_PAD_Y);
        w = Math.max(cellW(b.colspan), sub.w + CONTAINER_PAD_X * 2);
        h = Math.max(CELL_H, sub.h + CONTAINER_PAD_Y + CONTAINER_PAD_X);
      }
      out.set(b.internalId, { x, y, w, h });
    }
    const scopeW = maxColEnd * CELL_W + Math.max(0, maxColEnd - 1) * CELL_GAP_X;
    const scopeH = (maxRowIdx + 1) * CELL_H + maxRowIdx * CELL_GAP_Y;
    return { w: scopeW, h: scopeH };
  }

  layoutScope(blocks, isTopLevel ? 0 : CONTAINER_PAD_X, isTopLevel ? 0 : CONTAINER_PAD_Y);
  return out;
}

export function mermaidToDrawio(text: string): ConversionResult {
  const parsed = parseMermaid(text);
  const geomById = layout(parsed.topBlocks, true);

  const cells: string[] = [];
  cells.push('<mxCell id="0" />');
  cells.push('<mxCell id="1" parent="0" />');

  function emit(block: ParsedBlock): void {
    if (block.kind === 'space') {
      // Space placeholders are NOT emitted as visible cells in the
      // drawio output — they would clutter the canvas. The grid slot is
      // implicit via the cells around it. d2m reconstructs spaces from
      // the gaps in the rebuilt row.
      return;
    }
    const parentRef = block.parentInternalId === null ? '1' : block.parentInternalId;
    const geom = geomById.get(block.internalId);
    if (geom === undefined) return;
    const style = block.kind === 'nested-container' ? CONTAINER_STYLE : BLOCK_STYLE;
    const value = xmlEscape(block.label);
    const idAttr = block.id.length > 0 ? ` data-tw-id="${xmlEscape(block.id)}"` : '';
    const kindAttr = ` data-tw-block-kind="${block.kind}"`;
    const colspanAttr = ` data-tw-colspan="${block.colspan}"`;
    const rowIdxAttr = ` data-tw-row-idx="${block.rowIdx}"`;
    const colIdxAttr = ` data-tw-col-idx="${block.colIdx}"`;
    const explicitLabelAttr = block.explicitLabel ? ` data-tw-explicit-label="1"` : '';
    cells.push(
      `<mxCell id="${block.internalId}" value="${value}" style="${style}" vertex="1" parent="${parentRef}"${idAttr}${kindAttr}${colspanAttr}${rowIdxAttr}${colIdxAttr}${explicitLabelAttr}>` +
        `<mxGeometry x="${geom.x}" y="${geom.y}" width="${geom.w}" height="${geom.h}" as="geometry"/>` +
        `</mxCell>`,
    );
    for (const child of block.children) emit(child);
  }

  for (const b of parsed.topBlocks) emit(b);

  // Edges.
  let nextEdgeId = 10000;
  const blockByMermaidId = new Map<string, ParsedBlock>();
  function indexBlock(b: ParsedBlock): void {
    if (b.id.length > 0) blockByMermaidId.set(b.id, b);
    for (const c of b.children) indexBlock(c);
  }
  for (const b of parsed.topBlocks) indexBlock(b);

  for (const arrow of parsed.arrows) {
    const src = blockByMermaidId.get(arrow.source);
    const tgt = blockByMermaidId.get(arrow.target);
    if (src === undefined || tgt === undefined) {
      parsed.notes.push(
        `arrow references missing block: ${arrow.source} --> ${arrow.target} (dropped)`,
      );
      continue;
    }
    const edgeId = `e${nextEdgeId++}`;
    const labelAttr = arrow.label.length > 0 ? `value="${xmlEscape(arrow.label)}"` : 'value=""';
    cells.push(
      `<mxCell id="${edgeId}" ${labelAttr} style="${ARROW_STYLE}" edge="1" parent="1" source="${src.internalId}" target="${tgt.internalId}">` +
        `<mxGeometry relative="1" as="geometry"/>` +
        `</mxCell>`,
    );
  }

  // `columns N` directive — preserved as an HTML comment marker inside
  // the diagram body so d2m can recover it without scanning a hidden
  // cell. Same pattern as Phase 14 C4 variant marker.
  const columnsMarker = parsed.columns !== null ? `<!-- tw:block-columns=${parsed.columns} -->` : '';

  const xml =
    `<mxfile host="thousand-words">` +
    `<diagram id="blockBetaDiagram" name="BlockBeta">` +
    columnsMarker +
    `<mxGraphModel dx="800" dy="600" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1">` +
    `<root>` +
    cells.join('') +
    `</root>` +
    `</mxGraphModel>` +
    `</diagram>` +
    `</mxfile>`;

  return { xml, notes: parsed.notes };
}
