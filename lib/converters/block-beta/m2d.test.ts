/**
 * Acceptance A5 (block-beta row) — Mermaid → draw.io conversion.
 *
 * Phase 17 covers Mermaid `block-beta` per design §K3a block-beta row
 * (rectangles with `rounded=0`; nested blocks as containers; `columns N`
 * directive maps to grid layout) and §A5 block-beta row (≥4 fixtures:
 * columns, blocks-in-blocks, arrows between blocks). Beta grammar is
 * pinned to Mermaid `~11.4.0` per design §5 (R10).
 *
 * Per A5 (i)-(v) per fixture:
 *  (i)   produced XML is well-formed (starts with `<mxfile>`, contains
 *        `<mxGraphModel>`).
 *  (ii)  expected cell `id`/`vertex`/`edge`/`source`/`target` attrs;
 *        each block is a rectangle, each nested `block:id ... end` is a
 *        swimlane container; arrows become edges.
 *  (iii) expected `value` text (HTML-decoded) — the block id or
 *        explicit `["label"]` text.
 *  (iv)  parent-child preserved — every nested block's inner cells
 *        parent to the container cell.
 *  (v)   `notes[]` is an array (may be empty).
 *
 * The `columns N` directive is preserved as an HTML comment marker
 * `<!-- tw:block-columns=N -->` inside the diagram body (same pattern as
 * Phase 14 C4 variant marker) so d2m can reconstruct the row layout.
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse as parseHtml } from 'node-html-parser';
import { mermaidToDrawio } from './m2d';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIX = join(HERE, '__fixtures__', 'm2d');

function read(name: string): string {
  return readFileSync(join(FIX, name), 'utf-8');
}

interface CellInfo {
  id: string;
  vertex: boolean;
  edge: boolean;
  source: string | null;
  target: string | null;
  value: string | null;
  style: string | null;
  parent: string | null;
  twId: string | null;
  twColspan: string | null;
  twBlockKind: string | null;
  twRowIdx: string | null;
  twColIdx: string | null;
}

function decode(s: string | null): string | null {
  if (s === null) return null;
  return s
    .replace(/&#10;/g, '\n')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"');
}

function parseCells(xml: string): CellInfo[] {
  const root = parseHtml(xml);
  const cells = root.querySelectorAll('mxcell');
  return cells.map((c) => ({
    id: c.getAttribute('id') ?? '',
    vertex: c.getAttribute('vertex') === '1',
    edge: c.getAttribute('edge') === '1',
    source: c.getAttribute('source') ?? null,
    target: c.getAttribute('target') ?? null,
    value: decode(c.getAttribute('value') ?? null),
    style: c.getAttribute('style') ?? null,
    parent: c.getAttribute('parent') ?? null,
    twId: c.getAttribute('data-tw-id') ?? null,
    twColspan: c.getAttribute('data-tw-colspan') ?? null,
    twBlockKind: c.getAttribute('data-tw-block-kind') ?? null,
    twRowIdx: c.getAttribute('data-tw-row-idx') ?? null,
    twColIdx: c.getAttribute('data-tw-col-idx') ?? null,
  }));
}

function blockByTwId(cells: CellInfo[], id: string): CellInfo | undefined {
  return cells.find((c) => c.vertex && c.twId === id);
}

describe('block-beta Mermaid → draw.io (A5)', () => {
  it('01-columns-row: columns 3 with three blocks in a row', () => {
    const { xml, notes } = mermaidToDrawio(read('01-columns-row.mmd'));
    expect(xml.startsWith('<mxfile')).toBe(true);
    expect(xml).toContain('<mxGraphModel');
    expect(Array.isArray(notes)).toBe(true);
    expect(notes).toEqual([]);

    // `columns N` preserved via HTML comment marker (design §K3a notes).
    expect(xml).toContain('tw:block-columns=3');

    const cells = parseCells(xml);
    const a = blockByTwId(cells, 'A');
    const b = blockByTwId(cells, 'B');
    const c = blockByTwId(cells, 'C');
    expect(a).toBeDefined();
    expect(b).toBeDefined();
    expect(c).toBeDefined();
    expect(a?.value).toBe('A');
    expect(b?.value).toBe('B');
    expect(c?.value).toBe('C');
    // All three blocks are regular rectangles parented to root.
    for (const cell of [a, b, c]) {
      expect(cell?.style ?? '').toMatch(/rounded=0/);
      expect(cell?.twBlockKind).toBe('block');
      expect(cell?.parent).toBe('1');
      expect(cell?.twColspan).toBe('1');
    }
    // Row-major col indices 0, 1, 2 on the single row.
    expect(a?.twRowIdx).toBe('0');
    expect(b?.twRowIdx).toBe('0');
    expect(c?.twRowIdx).toBe('0');
    expect(a?.twColIdx).toBe('0');
    expect(b?.twColIdx).toBe('1');
    expect(c?.twColIdx).toBe('2');

    // No edges in this fixture.
    expect(cells.filter((cc) => cc.edge)).toEqual([]);
  });

  it('02-nested-block: outer container with two inner blocks', () => {
    const { xml, notes } = mermaidToDrawio(read('02-nested-block.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    expect(notes).toEqual([]);
    expect(xml).toContain('tw:block-columns=2');

    const cells = parseCells(xml);
    const outer = blockByTwId(cells, 'outer');
    const group = blockByTwId(cells, 'group');
    const inner1 = blockByTwId(cells, 'inner1');
    const inner2 = blockByTwId(cells, 'inner2');

    expect(outer).toBeDefined();
    expect(group).toBeDefined();
    expect(inner1).toBeDefined();
    expect(inner2).toBeDefined();

    // The `block:group` container uses the swimlane kind; its inner
    // blocks parent to it (preserving parent-child per A5 (iv)).
    expect(group?.twBlockKind).toBe('nested-container');
    expect(group?.style ?? '').toMatch(/swimlane/);
    expect(outer?.twBlockKind).toBe('block');
    expect(inner1?.twBlockKind).toBe('block');
    expect(inner2?.twBlockKind).toBe('block');
    expect(inner1?.parent).toBe(group?.id);
    expect(inner2?.parent).toBe(group?.id);
    expect(outer?.parent).toBe('1');
  });

  it('03-spans: blocks spanning multiple columns via :N', () => {
    const { xml, notes } = mermaidToDrawio(read('03-spans.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    expect(notes).toEqual([]);
    expect(xml).toContain('tw:block-columns=3');

    const cells = parseCells(xml);
    const wide = blockByTwId(cells, 'wide');
    const narrow = blockByTwId(cells, 'narrow');
    const a = blockByTwId(cells, 'a');
    const b = blockByTwId(cells, 'b');
    const c = blockByTwId(cells, 'c');

    expect(wide).toBeDefined();
    expect(narrow).toBeDefined();
    expect(a).toBeDefined();
    expect(b).toBeDefined();
    expect(c).toBeDefined();

    // wide:2 → colspan 2 (occupies cols 0-1), narrow → colspan 1 at col 2.
    expect(wide?.twColspan).toBe('2');
    expect(wide?.twRowIdx).toBe('0');
    expect(wide?.twColIdx).toBe('0');
    expect(narrow?.twColspan).toBe('1');
    expect(narrow?.twRowIdx).toBe('0');
    expect(narrow?.twColIdx).toBe('2');

    // Row 2: a b c each colspan 1 at col 0, 1, 2.
    expect(a?.twRowIdx).toBe('1');
    expect(b?.twRowIdx).toBe('1');
    expect(c?.twRowIdx).toBe('1');
    expect(a?.twColIdx).toBe('0');
    expect(b?.twColIdx).toBe('1');
    expect(c?.twColIdx).toBe('2');

    // Wide cell's geometry width is twice the narrow cell's width.
    const root = parseHtml(xml);
    function widthOf(id: string): number {
      const cell = root.querySelectorAll('mxcell').find((cc) => cc.getAttribute('id') === id);
      const geom = cell?.querySelector('mxgeometry');
      return Number(geom?.getAttribute('width') ?? '0');
    }
    expect(widthOf(wide?.id ?? '')).toBe(widthOf(narrow?.id ?? '') * 2);
  });

  it('04-arrows: blocks with arrows between them', () => {
    const { xml, notes } = mermaidToDrawio(read('04-arrows.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    expect(notes).toEqual([]);
    expect(xml).toContain('tw:block-columns=3');

    const cells = parseCells(xml);
    const a = blockByTwId(cells, 'A');
    const b = blockByTwId(cells, 'B');
    const c = blockByTwId(cells, 'C');
    expect(a).toBeDefined();
    expect(b).toBeDefined();
    expect(c).toBeDefined();

    const edges = cells.filter((cc) => cc.edge);
    expect(edges.length).toBe(2);
    // Edges A → B, B → C.
    expect(edges[0].source).toBe(a?.id);
    expect(edges[0].target).toBe(b?.id);
    expect(edges[1].source).toBe(b?.id);
    expect(edges[1].target).toBe(c?.id);
    for (const e of edges) {
      expect(e.style ?? '').toMatch(/endArrow=classic/);
    }
  });
});
