/**
 * Acceptance A5 (mindmap row) — Mermaid → draw.io conversion.
 *
 * Phase 15 covers Mermaid `mindmap` per design §K3a mindmap row
 * (rectangles with `rounded=1` from `general`; central root + radial
 * children; tree structure encoded as parent-child cell relations;
 * round-trip preserves indent depth via cell parent chain) and §A5
 * mindmap row (≥4 fixtures: single root, indented branches, node
 * shapes).
 *
 * Per A5 (i)-(v) per fixture:
 *  (i)   produced XML is well-formed (starts with `<mxfile>`, contains
 *        `<mxGraphModel>`).
 *  (ii)  expected cell `id`/`vertex`/`edge`/`source`/`target` attrs.
 *  (iii) expected `value` text (HTML-decoded) — node label.
 *  (iv)  parent-child preserved — root cells parent to `1`; every
 *        non-root node parents to the cell of its immediate
 *        enclosing-indent ancestor.
 *  (v)   `notes[]` is an array (may be empty).
 *
 * Tree edges are emitted with `data-tw-mindmap-edge` so d2m drops
 * them rather than re-emitting them as explicit branches.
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
  twShape: string | null;
  twMindmapEdge: string | null;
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
    twShape: c.getAttribute('data-tw-shape') ?? null,
    twMindmapEdge: c.getAttribute('data-tw-mindmap-edge') ?? null,
  }));
}

function vertexByTwId(cells: CellInfo[], twId: string): CellInfo | undefined {
  return cells.find((c) => c.vertex && c.twId === twId);
}

describe('mindmap Mermaid → draw.io (A5)', () => {
  it('01-simple-root-children: single root with two leaves', () => {
    const { xml, notes } = mermaidToDrawio(read('01-simple-root-children.mmd'));
    expect(xml.startsWith('<mxfile')).toBe(true);
    expect(xml).toContain('<mxGraphModel');
    expect(Array.isArray(notes)).toBe(true);

    const cells = parseCells(xml);
    const root = vertexByTwId(cells, 'root');
    const leaf1 = vertexByTwId(cells, 'Leaf1');
    const leaf2 = vertexByTwId(cells, 'Leaf2');
    expect(root).toBeDefined();
    expect(leaf1).toBeDefined();
    expect(leaf2).toBeDefined();

    // All vertices use rounded rectangle style (general/rounded=1).
    expect(root?.style ?? '').toMatch(/rounded=1/);
    expect(leaf1?.style ?? '').toMatch(/rounded=1/);
    expect(leaf2?.style ?? '').toMatch(/rounded=1/);

    // Root shape is circle ((Origin)).
    expect(root?.twShape).toBe('circle');
    expect(root?.value).toBe('Origin');
    // Leaves default shape, value = label.
    expect(leaf1?.twShape).toBe('default');
    expect(leaf1?.value).toBe('Leaf1');
    expect(leaf2?.twShape).toBe('default');
    expect(leaf2?.value).toBe('Leaf2');

    // Parent chain: root → '1', leaves → root.id.
    expect(root?.parent).toBe('1');
    expect(leaf1?.parent).toBe(root?.id);
    expect(leaf2?.parent).toBe(root?.id);

    // Two tree edges from root to each leaf, both marked
    // data-tw-mindmap-edge.
    const treeEdges = cells.filter((c) => c.edge && c.twMindmapEdge === '1');
    expect(treeEdges.length).toBe(2);
    const sources = new Set(treeEdges.map((e) => e.source));
    const targets = new Set(treeEdges.map((e) => e.target));
    expect(sources).toEqual(new Set([root?.id]));
    expect(targets).toEqual(new Set([leaf1?.id, leaf2?.id]));
  });

  it('02-nested: 3+ levels of indentation', () => {
    const { xml, notes } = mermaidToDrawio(read('02-nested.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    expect(xml).toContain('<mxGraphModel');

    const cells = parseCells(xml);
    const root = vertexByTwId(cells, 'root');
    const branch1 = vertexByTwId(cells, 'Branch1');
    const branch2 = vertexByTwId(cells, 'Branch2');
    const leaf1 = vertexByTwId(cells, 'Leaf1');
    const leaf2 = vertexByTwId(cells, 'Leaf2');
    const sub = vertexByTwId(cells, 'SubBranch');
    const deep = vertexByTwId(cells, 'DeepLeaf');

    for (const v of [root, branch1, branch2, leaf1, leaf2, sub, deep]) {
      expect(v).toBeDefined();
      expect(v?.style ?? '').toMatch(/rounded=1/);
    }

    // Tree parent chain through 4 levels.
    expect(root?.parent).toBe('1');
    expect(branch1?.parent).toBe(root?.id);
    expect(branch2?.parent).toBe(root?.id);
    expect(leaf1?.parent).toBe(branch1?.id);
    expect(leaf2?.parent).toBe(branch1?.id);
    expect(sub?.parent).toBe(branch2?.id);
    expect(deep?.parent).toBe(sub?.id);

    // Six edges total — one per child-to-parent relation.
    const treeEdges = cells.filter((c) => c.edge && c.twMindmapEdge === '1');
    expect(treeEdges.length).toBe(6);
  });

  it('03-shapes: covers circle, round, square, hex shape decorations', () => {
    const { xml, notes } = mermaidToDrawio(read('03-shapes.mmd'));
    expect(Array.isArray(notes)).toBe(true);

    const cells = parseCells(xml);
    const root = vertexByTwId(cells, 'root');
    const a = vertexByTwId(cells, 'A');
    const b = vertexByTwId(cells, 'B');
    const c = vertexByTwId(cells, 'C');
    expect(root).toBeDefined();
    expect(a).toBeDefined();
    expect(b).toBeDefined();
    expect(c).toBeDefined();

    expect(root?.twShape).toBe('circle');
    expect(root?.value).toBe('Origin');
    expect(a?.twShape).toBe('round');
    expect(a?.value).toBe('Round');
    expect(b?.twShape).toBe('square');
    expect(b?.value).toBe('Square');
    expect(c?.twShape).toBe('hex');
    expect(c?.value).toBe('Hex');

    // Style still has rounded=1 base (per K3a row); shape-specific
    // style varies by decoration but all share the general/rounded
    // base.
    for (const v of [root, a, b, c]) {
      expect(v?.style ?? '').toMatch(/rounded=1/);
    }

    // Parent chain.
    expect(root?.parent).toBe('1');
    expect(a?.parent).toBe(root?.id);
    expect(b?.parent).toBe(root?.id);
    expect(c?.parent).toBe(root?.id);
  });

  it('04-multi-line-text: nodes with multi-word labels', () => {
    const { xml, notes } = mermaidToDrawio(read('04-multi-line-text.mmd'));
    expect(Array.isArray(notes)).toBe(true);

    const cells = parseCells(xml);
    const root = vertexByTwId(cells, 'root');
    expect(root).toBeDefined();
    expect(root?.twShape).toBe('circle');
    expect(root?.value).toBe('Main Concept');

    // Multi-word default-shape children: label = id text.
    const sub = vertexByTwId(cells, 'Sub Topic One');
    const another = vertexByTwId(cells, 'Another Multi Word Branch');
    expect(sub).toBeDefined();
    expect(another).toBeDefined();
    expect(sub?.value).toBe('Sub Topic One');
    expect(another?.value).toBe('Another Multi Word Branch');
    expect(sub?.parent).toBe(root?.id);
    expect(another?.parent).toBe(root?.id);
  });
});
