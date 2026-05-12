/**
 * Acceptance A5 (stateDiagram-v2 row) — Mermaid → draw.io conversion.
 *
 * Runs the stateDiagram fixtures from `__fixtures__/m2d/` and asserts,
 * per A5 (i)-(v):
 *   (i)   produced XML is well-formed (starts with `<mxfile>`, contains
 *         `<mxGraphModel>`).
 *   (ii)  expected cell `id`/`vertex`/`edge`/`source`/`target` attrs.
 *   (iii) expected `value` text (HTML-decoded) — state names on cells,
 *         transition labels on edges.
 *   (iv)  parent-child preserved — composite state bodies parent to
 *         their swimlane container, not to root `1`.
 *   (v)   `notes[]` is an array (may be empty); v1 syntax records the
 *         auto-upgrade in notes.
 *
 * Fixture set (≥6 per design §A5): initial/final + simple transitions
 * (01), labelled transitions (02), composite state (03), choice node
 * (04), fork/join (05), v1-syntax accepted (06).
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
  twStereotype: string | null;
  twKind: string | null;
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
    value: c.getAttribute('value') ?? null,
    style: c.getAttribute('style') ?? null,
    parent: c.getAttribute('parent') ?? null,
    twId: c.getAttribute('data-tw-id') ?? null,
    twStereotype: c.getAttribute('data-tw-stereotype') ?? null,
    twKind: c.getAttribute('data-tw-kind') ?? null,
  }));
}

/** Find the state vertex for a Mermaid identifier (matches data-tw-id). */
function stateVertex(cells: CellInfo[], twId: string): CellInfo | undefined {
  return cells.find((c) => c.vertex && c.twId === twId);
}

/** Find a transition edge by Mermaid source/target ids. */
function transitionEdge(
  cells: CellInfo[],
  srcTwId: string,
  tgtTwId: string,
): CellInfo | undefined {
  const src = stateVertex(cells, srcTwId);
  const tgt = stateVertex(cells, tgtTwId);
  if (!src || !tgt) return undefined;
  return cells.find((c) => c.edge && c.source === src.id && c.target === tgt.id);
}

describe('stateDiagram Mermaid → draw.io (A5)', () => {
  it('01-simple-transition: initial/final cells + chained transitions', () => {
    const { xml, notes } = mermaidToDrawio(read('01-simple-transition.mmd'));
    expect(xml.startsWith('<mxfile')).toBe(true);
    expect(xml).toContain('<mxGraphModel');
    expect(Array.isArray(notes)).toBe(true);
    const cells = parseCells(xml);
    // Initial pseudo-state — start1 shape.
    const initial = cells.find(
      (c) => c.vertex && (c.style ?? '').includes('start1'),
    );
    expect(initial).toBeDefined();
    expect(initial?.parent).toBe('1');
    // Final pseudo-state — end1 shape.
    const final = cells.find(
      (c) => c.vertex && (c.style ?? '').includes('end1'),
    );
    expect(final).toBeDefined();
    expect(final?.parent).toBe('1');
    // Two named states: Idle, Active.
    const idle = stateVertex(cells, 'Idle');
    const active = stateVertex(cells, 'Active');
    expect(idle).toBeDefined();
    expect(active).toBeDefined();
    expect(idle?.style ?? '').toMatch(/umlState/);
    expect(active?.style ?? '').toMatch(/umlState/);
    expect(idle?.value).toBe('Idle');
    expect(active?.value).toBe('Active');
    // Transition Idle → Active (no label).
    const edge = transitionEdge(cells, 'Idle', 'Active');
    expect(edge).toBeDefined();
    expect(edge?.value === null || edge?.value === '').toBe(true);
  });

  it('02-labelled-transition: edge value carries transition label text', () => {
    const { xml, notes } = mermaidToDrawio(read('02-labelled-transition.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    const cells = parseCells(xml);
    const start = transitionEdge(cells, 'Idle', 'Active');
    expect(start).toBeDefined();
    expect(start?.value).toBe('start');
    const stop = transitionEdge(cells, 'Active', 'Idle');
    expect(stop).toBeDefined();
    expect(stop?.value).toBe('stop');
  });

  it('03-composite-state: nested states parent to swimlane container', () => {
    const { xml, notes } = mermaidToDrawio(read('03-composite-state.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    const cells = parseCells(xml);
    // Composite state Outer is a swimlane.
    const outer = stateVertex(cells, 'Outer');
    expect(outer).toBeDefined();
    expect(outer?.style ?? '').toMatch(/swimlane/);
    expect(outer?.value).toBe('Outer');
    // Inner1 and Inner2 parent to outer.
    const inner1 = stateVertex(cells, 'Inner1');
    const inner2 = stateVertex(cells, 'Inner2');
    expect(inner1).toBeDefined();
    expect(inner2).toBeDefined();
    expect(inner1?.parent).toBe(outer?.id);
    expect(inner2?.parent).toBe(outer?.id);
    // Inner transition exists.
    const innerEdge = transitionEdge(cells, 'Inner1', 'Inner2');
    expect(innerEdge).toBeDefined();
  });

  it('04-choice-node: <<choice>> emits decision (diamond) shape', () => {
    const { xml, notes } = mermaidToDrawio(read('04-choice-node.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    const cells = parseCells(xml);
    const choice = stateVertex(cells, 'choice1');
    expect(choice).toBeDefined();
    expect(choice?.style ?? '').toMatch(/decision/);
    expect(choice?.twStereotype).toBe('choice');
    // Edges out of choice → A and choice → B.
    const toA = transitionEdge(cells, 'choice1', 'A');
    const toB = transitionEdge(cells, 'choice1', 'B');
    expect(toA).toBeDefined();
    expect(toB).toBeDefined();
  });

  it('05-fork-join: <<fork>> + <<join>> emit narrow bar shapes', () => {
    const { xml, notes } = mermaidToDrawio(read('05-fork-join.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    const cells = parseCells(xml);
    const fork = stateVertex(cells, 'fork1');
    const joinV = stateVertex(cells, 'join1');
    expect(fork).toBeDefined();
    expect(joinV).toBeDefined();
    // Both fork and join use the same bar style (shape=line + strokeWidth).
    expect(fork?.style ?? '').toMatch(/shape=line/);
    expect(fork?.style ?? '').toMatch(/strokeWidth=8/);
    expect(joinV?.style ?? '').toMatch(/shape=line/);
    expect(joinV?.style ?? '').toMatch(/strokeWidth=8/);
    expect(fork?.twStereotype).toBe('fork');
    expect(joinV?.twStereotype).toBe('join');
    // Split: fork1 → A and fork1 → B.
    expect(transitionEdge(cells, 'fork1', 'A')).toBeDefined();
    expect(transitionEdge(cells, 'fork1', 'B')).toBeDefined();
    // Merge: A → join1 and B → join1.
    expect(transitionEdge(cells, 'A', 'join1')).toBeDefined();
    expect(transitionEdge(cells, 'B', 'join1')).toBeDefined();
  });

  it('06-v1-syntax: stateDiagram (v1) is accepted and produces same shapes as v2; notes records the auto-upgrade', () => {
    const { xml, notes } = mermaidToDrawio(read('06-v1-syntax.mmd'));
    expect(xml.startsWith('<mxfile')).toBe(true);
    expect(Array.isArray(notes)).toBe(true);
    // The v1 → v2 auto-upgrade must surface as a note (design §K3).
    expect(notes.some((n) => /v1.*upgrade.*v2|upgraded/i.test(n))).toBe(true);
    const cells = parseCells(xml);
    // Same IR as v2: start1, end1, Idle state.
    expect(cells.some((c) => c.vertex && (c.style ?? '').includes('start1'))).toBe(true);
    expect(cells.some((c) => c.vertex && (c.style ?? '').includes('end1'))).toBe(true);
    const idle = stateVertex(cells, 'Idle');
    expect(idle).toBeDefined();
    expect(idle?.style ?? '').toMatch(/umlState/);
  });
});
