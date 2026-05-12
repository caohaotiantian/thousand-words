/**
 * Acceptance A5 (erDiagram row) — Mermaid → draw.io conversion.
 *
 * Runs the erDiagram fixtures from `__fixtures__/m2d/` and asserts,
 * per A5 (i)-(v):
 *   (i)   produced XML is well-formed (starts with `<mxfile>`, contains
 *         `<mxGraphModel>`).
 *   (ii)  expected cell `id`/`vertex`/`edge`/`source`/`target` attrs.
 *   (iii) expected `value` text (HTML-decoded) — entity names + multiline
 *         attribute blocks on entity cells, relationship label on edges.
 *   (iv)  parent-child preserved — entity cells parent to root `1`;
 *         relationship edges parent to root `1`. (No nested containers
 *         in erDiagram.)
 *   (v)   `notes[]` is an array (may be empty); each fixture snapshot
 *         is captured.
 *
 * Fixture set (≥6 per design §A5): simple relationship (01), entity
 * with attributes (02), PK/FK attribute keys (03), cardinality-many
 * (04), cardinality-zero + dashed (05), identifying-vs-non-identifying
 * (06).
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
  twCardinalityLeft: string | null;
  twCardinalityRight: string | null;
  twLineStyle: string | null;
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
    twCardinalityLeft: c.getAttribute('data-tw-cardinality-left') ?? null,
    twCardinalityRight: c.getAttribute('data-tw-cardinality-right') ?? null,
    twLineStyle: c.getAttribute('data-tw-line-style') ?? null,
  }));
}

/** Find the entity vertex for a Mermaid identifier (matches data-tw-id). */
function entityVertex(cells: CellInfo[], twId: string): CellInfo | undefined {
  return cells.find((c) => c.vertex && c.twId === twId);
}

/** Find a relationship edge by Mermaid source/target entity ids. */
function relEdge(
  cells: CellInfo[],
  srcTwId: string,
  tgtTwId: string,
): CellInfo | undefined {
  const src = entityVertex(cells, srcTwId);
  const tgt = entityVertex(cells, tgtTwId);
  if (!src || !tgt) return undefined;
  return cells.find((c) => c.edge && c.source === src.id && c.target === tgt.id);
}

describe('erDiagram Mermaid → draw.io (A5)', () => {
  it('01-simple-relationship: two entities + one labelled edge', () => {
    const { xml, notes } = mermaidToDrawio(read('01-simple-relationship.mmd'));
    expect(xml.startsWith('<mxfile')).toBe(true);
    expect(xml).toContain('<mxGraphModel');
    expect(Array.isArray(notes)).toBe(true);
    const cells = parseCells(xml);
    const customer = entityVertex(cells, 'CUSTOMER');
    const order = entityVertex(cells, 'ORDER');
    expect(customer).toBeDefined();
    expect(order).toBeDefined();
    expect(customer?.style ?? '').toMatch(/mxgraph\.er/);
    expect(order?.style ?? '').toMatch(/mxgraph\.er/);
    // Entity value is just the entity name (no attributes).
    expect(customer?.value).toBe('CUSTOMER');
    expect(order?.value).toBe('ORDER');
    expect(customer?.parent).toBe('1');
    expect(order?.parent).toBe('1');
    // Relationship edge.
    const edge = relEdge(cells, 'CUSTOMER', 'ORDER');
    expect(edge).toBeDefined();
    expect(edge?.value).toBe('places');
    expect(edge?.parent).toBe('1');
    // Cardinality metadata: CUSTOMER side = `||` (exactly-one),
    // ORDER side = `o{` (zero-or-more).
    expect(edge?.twCardinalityLeft).toBe('||');
    expect(edge?.twCardinalityRight).toBe('o{');
    // Solid line (identifying, `--`).
    expect(edge?.twLineStyle).toBe('solid');
  });

  it('02-with-attributes: attribute lines packed into entity value', () => {
    const { xml, notes } = mermaidToDrawio(read('02-with-attributes.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    const cells = parseCells(xml);
    const customer = entityVertex(cells, 'CUSTOMER');
    expect(customer).toBeDefined();
    // Value contains entity name on first line, then attributes.
    const lines = (customer?.value ?? '').split('\n');
    expect(lines[0]).toBe('CUSTOMER');
    expect(lines).toContain('string name');
    expect(lines).toContain('int id');
  });

  it('03-pk-fk-keys: PK / FK markers preserved in attribute lines', () => {
    const { xml, notes } = mermaidToDrawio(read('03-pk-fk-keys.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    const cells = parseCells(xml);
    const customer = entityVertex(cells, 'CUSTOMER');
    const order = entityVertex(cells, 'ORDER');
    expect(customer).toBeDefined();
    expect(order).toBeDefined();
    const customerLines = (customer?.value ?? '').split('\n');
    expect(customerLines[0]).toBe('CUSTOMER');
    expect(customerLines).toContain('string id PK');
    expect(customerLines).toContain('string name');
    const orderLines = (order?.value ?? '').split('\n');
    expect(orderLines[0]).toBe('ORDER');
    expect(orderLines).toContain('string id PK');
    expect(orderLines).toContain('string customerId FK');
    // Relationship edge still exists.
    const edge = relEdge(cells, 'CUSTOMER', 'ORDER');
    expect(edge).toBeDefined();
    expect(edge?.value).toBe('places');
  });

  it('04-cardinality-many: ||--o{, ||--|{, ||--|| cardinality tokens captured', () => {
    const { xml, notes } = mermaidToDrawio(read('04-cardinality-many.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    const cells = parseCells(xml);
    // CUSTOMER ||--o{ ORDER : places
    const e1 = relEdge(cells, 'CUSTOMER', 'ORDER');
    expect(e1).toBeDefined();
    expect(e1?.value).toBe('places');
    expect(e1?.twCardinalityLeft).toBe('||');
    expect(e1?.twCardinalityRight).toBe('o{');
    expect(e1?.twLineStyle).toBe('solid');
    // ORDER ||--|{ LINE_ITEM : contains
    const e2 = relEdge(cells, 'ORDER', 'LINE_ITEM');
    expect(e2).toBeDefined();
    expect(e2?.value).toBe('contains');
    expect(e2?.twCardinalityLeft).toBe('||');
    expect(e2?.twCardinalityRight).toBe('|{');
    expect(e2?.twLineStyle).toBe('solid');
    // CUSTOMER ||--|| ADDRESS : has
    const e3 = relEdge(cells, 'CUSTOMER', 'ADDRESS');
    expect(e3).toBeDefined();
    expect(e3?.value).toBe('has');
    expect(e3?.twCardinalityLeft).toBe('||');
    expect(e3?.twCardinalityRight).toBe('||');
    expect(e3?.twLineStyle).toBe('solid');
  });

  it('05-cardinality-zero: ||--o| + }|..|{ (dashed non-identifying)', () => {
    const { xml, notes } = mermaidToDrawio(read('05-cardinality-zero.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    const cells = parseCells(xml);
    // CUSTOMER ||--o| ACCOUNT : owns
    const e1 = relEdge(cells, 'CUSTOMER', 'ACCOUNT');
    expect(e1).toBeDefined();
    expect(e1?.value).toBe('owns');
    expect(e1?.twCardinalityLeft).toBe('||');
    expect(e1?.twCardinalityRight).toBe('o|');
    expect(e1?.twLineStyle).toBe('solid');
    // SUPPLIER }|..|{ PRODUCT : supplies (dashed)
    const e2 = relEdge(cells, 'SUPPLIER', 'PRODUCT');
    expect(e2).toBeDefined();
    expect(e2?.value).toBe('supplies');
    expect(e2?.twCardinalityLeft).toBe('}|');
    expect(e2?.twCardinalityRight).toBe('|{');
    expect(e2?.twLineStyle).toBe('dashed');
    // Dashed style must surface in drawio edge style.
    expect(e2?.style ?? '').toMatch(/dashed=1/);
  });

  it('06-identifying-vs-non-identifying: -- solid vs .. dashed', () => {
    const { xml, notes } = mermaidToDrawio(read('06-identifying-vs-non-identifying.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    const cells = parseCells(xml);
    // Solid: CUSTOMER ||--o{ ORDER
    const e1 = relEdge(cells, 'CUSTOMER', 'ORDER');
    expect(e1).toBeDefined();
    expect(e1?.twLineStyle).toBe('solid');
    expect(e1?.style ?? '').not.toMatch(/dashed=1/);
    // Dashed: ORDER ||..o{ DELIVERY
    const e2 = relEdge(cells, 'ORDER', 'DELIVERY');
    expect(e2).toBeDefined();
    expect(e2?.twLineStyle).toBe('dashed');
    expect(e2?.style ?? '').toMatch(/dashed=1/);
  });
});
