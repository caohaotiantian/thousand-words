/**
 * Acceptance A5 (sequenceDiagram row) — Mermaid → draw.io conversion.
 *
 * Runs the sequenceDiagram fixtures from `__fixtures__/m2d/` and
 * asserts, per A5 (i)-(v):
 *   (i)   produced XML is well-formed (starts with `<mxfile>`, contains
 *         `<mxGraphModel>`).
 *   (ii)  expected cell `id`/`vertex`/`edge`/`source`/`target` attrs.
 *   (iii) expected `value` text (HTML-decoded).
 *   (iv)  parent-child preserved for loop/alt/opt container blocks.
 *   (v)   `notes[]` is an array (may be empty).
 *
 * Fixture set covers: participants (01), actor (02), async arrow (03),
 * self-message (04), note (05), loop (06), alt+else (07), opt (08).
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

describe('sequenceDiagram Mermaid → draw.io (A5)', () => {
  it('01-simple: two participants + sync message A->>B: Hello', () => {
    const { xml, notes } = mermaidToDrawio(read('01-simple.mmd'));
    expect(xml.startsWith('<mxfile')).toBe(true);
    expect(xml).toContain('<mxGraphModel');
    expect(Array.isArray(notes)).toBe(true);
    const cells = parseCells(xml);
    const a = vertexByValue(cells, 'A');
    const b = vertexByValue(cells, 'B');
    expect(a).toBeDefined();
    expect(b).toBeDefined();
    expect(a?.style ?? '').toMatch(/umlLifeline/);
    expect(b?.style ?? '').toMatch(/umlLifeline/);
    const edge = cells.find((c) => c.edge && c.source === a?.id && c.target === b?.id);
    expect(edge).toBeDefined();
    expect(edge?.value).toBe('Hello');
    // Sync arrow → endArrow=classic on the edge.
    expect(edge?.style ?? '').toMatch(/endArrow=classic/);
  });

  it('02-actor: actor User + participant System + message', () => {
    const { xml, notes } = mermaidToDrawio(read('02-actor.mmd'));
    expect(xml).toContain('<mxGraphModel');
    expect(Array.isArray(notes)).toBe(true);
    const cells = parseCells(xml);
    const user = vertexByValue(cells, 'User');
    const system = vertexByValue(cells, 'System');
    expect(user).toBeDefined();
    expect(system).toBeDefined();
    // Actor variant carries an `actor` marker (tw-data) so d2m can
    // re-emit `actor` vs `participant`.
    expect(xml).toMatch(/data-tw-actor="1"/);
    const edge = cells.find((c) => c.edge && c.source === user?.id && c.target === system?.id);
    expect(edge).toBeDefined();
    expect(edge?.value).toBe('login');
  });

  it('03-async: A-->>B emits an open/dashed arrow', () => {
    const { xml, notes } = mermaidToDrawio(read('03-async.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    const cells = parseCells(xml);
    const edge = cells.find((c) => c.edge);
    expect(edge).toBeDefined();
    expect(edge?.value).toBe('ack');
    // Async arrow → endArrow=open AND dashed=1 per K3a sequence row.
    expect(edge?.style ?? '').toMatch(/endArrow=open/);
    expect(edge?.style ?? '').toMatch(/dashed=1/);
  });

  it('04-self-message: edge source === target with entry/exit offsets', () => {
    const { xml, notes } = mermaidToDrawio(read('04-self-message.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    const cells = parseCells(xml);
    const a = vertexByValue(cells, 'A');
    expect(a).toBeDefined();
    const edge = cells.find((c) => c.edge && c.source === a?.id && c.target === a?.id);
    expect(edge).toBeDefined();
    expect(edge?.value).toBe('thinking');
    // Self-message must carry entry/exit offsets so drawio does not
    // collapse it into a zero-length edge.
    expect(edge?.style ?? '').toMatch(/exitX=/);
    expect(edge?.style ?? '').toMatch(/entryX=/);
  });

  it('05-note: Note over A and Note right of B emit note shapes', () => {
    const { xml, notes } = mermaidToDrawio(read('05-note.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    const cells = parseCells(xml);
    const overNote = cells.find(
      (c) => c.vertex && (c.style ?? '').includes('shape=note') && c.value === 'thinking',
    );
    expect(overNote).toBeDefined();
    const rightNote = cells.find(
      (c) => c.vertex && (c.style ?? '').includes('shape=note') && c.value === 'deferred',
    );
    expect(rightNote).toBeDefined();
  });

  it('06-loop: loop every minute container parents its messages', () => {
    const { xml, notes } = mermaidToDrawio(read('06-loop.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    const cells = parseCells(xml);
    // Container has a swimlane-like style with a tw-block-kind marker.
    const container = cells.find(
      (c) => c.vertex && (c.style ?? '').includes('swimlane') && (c.value ?? '').includes('loop'),
    );
    expect(container).toBeDefined();
    // Both edges inside the loop must have parent = the loop container.
    const innerEdges = cells.filter((c) => c.edge && c.parent === container?.id);
    expect(innerEdges.length).toBe(2);
    // Edge labels appear in order: ping then pong.
    expect(innerEdges.map((e) => e.value)).toEqual(['ping', 'pong']);
  });

  it('07-alt: alt/else container is preserved with parent-child for both branches', () => {
    const { xml, notes } = mermaidToDrawio(read('07-alt.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    const cells = parseCells(xml);
    const container = cells.find(
      (c) => c.vertex && (c.style ?? '').includes('swimlane') && (c.value ?? '').startsWith('alt'),
    );
    expect(container).toBeDefined();
    const inner = cells.filter((c) => c.edge && c.parent === container?.id);
    expect(inner.length).toBe(2);
    expect(inner.map((e) => e.value)).toEqual(['ok', 'retry']);
  });

  it('08-opt: opt logged in container parents its single message', () => {
    const { xml, notes } = mermaidToDrawio(read('08-opt.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    const cells = parseCells(xml);
    const container = cells.find(
      (c) => c.vertex && (c.style ?? '').includes('swimlane') && (c.value ?? '').startsWith('opt'),
    );
    expect(container).toBeDefined();
    const inner = cells.filter((c) => c.edge && c.parent === container?.id);
    expect(inner.length).toBe(1);
    expect(inner[0].value).toBe('fetch profile');
  });
});
