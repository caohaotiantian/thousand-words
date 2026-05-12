/**
 * Acceptance A5 (flowchart row) — Mermaid → draw.io conversion.
 *
 * Runs the 12 flowchart fixtures from `__fixtures__/m2d/` and asserts,
 * per A5 (i)-(v):
 *   (i)   produced XML is well-formed (starts with `<mxfile>`, contains
 *         `<mxGraphModel>`).
 *   (ii)  expected cell `id`/`vertex`/`edge`/`source`/`target` attrs.
 *   (iii) expected `value` text (HTML-decoded).
 *   (iv)  parent-child preserved for subgraphs.
 *   (v)   `notes[]` is an array (may be empty).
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
}

function parseCells(xml: string): CellInfo[] {
  // node-html-parser normalises tag names to lowercase, so the selector
  // must match `mxcell` even though the source XML uses `<mxCell>`.
  const root = parseHtml(xml);
  const cells = root.querySelectorAll('mxcell');
  return cells.map((c) => ({
    id: c.getAttribute('id') ?? '',
    vertex: c.getAttribute('vertex') === '1',
    edge: c.getAttribute('edge') === '1',
    source: c.getAttribute('source') ?? null,
    target: c.getAttribute('target') ?? null,
    value: c.getAttribute('value') ?? null,
    style: c.getAttribute('style') ?? null,
    parent: c.getAttribute('parent') ?? null,
  }));
}

function vertexByValue(cells: CellInfo[], value: string): CellInfo | undefined {
  return cells.find((c) => c.vertex && c.value === value);
}

describe('flowchart Mermaid → draw.io (A5)', () => {
  it('01-simple: flowchart TD A --> B', () => {
    const { xml, notes } = mermaidToDrawio(read('01-simple.mmd'));
    expect(xml.startsWith('<mxfile')).toBe(true);
    expect(xml).toContain('<mxGraphModel');
    expect(Array.isArray(notes)).toBe(true);
    const cells = parseCells(xml);
    const a = vertexByValue(cells, 'A');
    const b = vertexByValue(cells, 'B');
    expect(a).toBeDefined();
    expect(b).toBeDefined();
    const edge = cells.find((c) => c.edge && c.source === a?.id && c.target === b?.id);
    expect(edge).toBeDefined();
  });

  it('02-labelled-edge: A -- "hello" --> B sets edge value', () => {
    const { xml, notes } = mermaidToDrawio(read('02-labelled-edge.mmd'));
    expect(xml).toContain('<mxGraphModel');
    expect(Array.isArray(notes)).toBe(true);
    const cells = parseCells(xml);
    const a = vertexByValue(cells, 'A');
    const b = vertexByValue(cells, 'B');
    const edge = cells.find((c) => c.edge && c.source === a?.id && c.target === b?.id);
    expect(edge).toBeDefined();
    expect(edge?.value).toBe('hello');
  });

  it('03-dotted-edge: A -.-> B yields dashed style', () => {
    const { xml, notes } = mermaidToDrawio(read('03-dotted-edge.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    const cells = parseCells(xml);
    const edge = cells.find((c) => c.edge);
    expect(edge).toBeDefined();
    expect(edge?.style ?? '').toMatch(/dashed=1/);
  });

  it('04-thick-edge: A ==> B yields strokeWidth=2', () => {
    const { xml, notes } = mermaidToDrawio(read('04-thick-edge.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    const cells = parseCells(xml);
    const edge = cells.find((c) => c.edge);
    expect(edge).toBeDefined();
    expect(edge?.style ?? '').toMatch(/strokeWidth=2/);
  });

  it('05-subgraph: members are children of the subgraph swimlane', () => {
    const { xml, notes } = mermaidToDrawio(read('05-subgraph.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    const cells = parseCells(xml);
    // Find the subgraph container (swimlane style).
    const container = cells.find((c) => c.vertex && (c.style ?? '').includes('swimlane'));
    expect(container).toBeDefined();
    const a = vertexByValue(cells, 'A');
    const b = vertexByValue(cells, 'B');
    expect(a?.parent).toBe(container?.id);
    expect(b?.parent).toBe(container?.id);
  });

  it('06-shape-square: A[Square Box] uses default rectangle and label "Square Box"', () => {
    const { xml, notes } = mermaidToDrawio(read('06-shape-square.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    const cells = parseCells(xml);
    const a = vertexByValue(cells, 'Square Box');
    expect(a).toBeDefined();
    // default rectangle: rounded=0 OR no shape= directive
    expect(a?.style ?? '').toMatch(/rounded=0/);
  });

  it('07-shape-round: A(Round) uses ellipse style', () => {
    const { xml, notes } = mermaidToDrawio(read('07-shape-round.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    const cells = parseCells(xml);
    const a = vertexByValue(cells, 'Round');
    expect(a).toBeDefined();
    expect(a?.style ?? '').toMatch(/ellipse/);
  });

  it('08-shape-diamond: A{Diamond} uses rhombus style', () => {
    const { xml, notes } = mermaidToDrawio(read('08-shape-diamond.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    const cells = parseCells(xml);
    const a = vertexByValue(cells, 'Diamond');
    expect(a).toBeDefined();
    expect(a?.style ?? '').toMatch(/rhombus/);
  });

  it('09-shape-circle: A((Circle)) uses ellipse with perimeter=ellipsePerimeter', () => {
    const { xml, notes } = mermaidToDrawio(read('09-shape-circle.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    const cells = parseCells(xml);
    const a = vertexByValue(cells, 'Circle');
    expect(a).toBeDefined();
    expect(a?.style ?? '').toMatch(/ellipse/);
    expect(a?.style ?? '').toMatch(/perimeter=ellipsePerimeter/);
  });

  it('10-shape-parallelogram: A[/Parallelogram/] uses parallelogram shape', () => {
    const { xml, notes } = mermaidToDrawio(read('10-shape-parallelogram.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    const cells = parseCells(xml);
    const a = vertexByValue(cells, 'Parallelogram');
    expect(a).toBeDefined();
    expect(a?.style ?? '').toMatch(/parallelogram/);
  });

  it('11-multi-edge: A --> B --> C emits two edges A→B and B→C', () => {
    const { xml, notes } = mermaidToDrawio(read('11-multi-edge.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    const cells = parseCells(xml);
    const a = vertexByValue(cells, 'A');
    const b = vertexByValue(cells, 'B');
    const c = vertexByValue(cells, 'C');
    expect(a).toBeDefined();
    expect(b).toBeDefined();
    expect(c).toBeDefined();
    expect(cells.find((e) => e.edge && e.source === a?.id && e.target === b?.id)).toBeDefined();
    expect(cells.find((e) => e.edge && e.source === b?.id && e.target === c?.id)).toBeDefined();
  });

  it('12-direction-lr: flowchart LR records direction in the diagram comment', () => {
    const { xml, notes } = mermaidToDrawio(read('12-direction-lr.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    // Direction is stored in a comment so d2m can recover it.
    expect(xml).toContain('LR');
  });
});
