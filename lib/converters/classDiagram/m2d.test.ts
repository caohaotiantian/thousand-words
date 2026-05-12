/**
 * Acceptance A5 (classDiagram row) — Mermaid → draw.io conversion.
 *
 * Runs the classDiagram fixtures from `__fixtures__/m2d/` and asserts,
 * per A5 (i)-(v):
 *   (i)   produced XML is well-formed (starts with `<mxfile>`, contains
 *         `<mxGraphModel>`).
 *   (ii)  expected cell `id`/`vertex`/`edge`/`source`/`target` attrs.
 *   (iii) expected `value` text (HTML-decoded), including class headers
 *         and member lines with visibility prefixes.
 *   (iv)  parent-child preserved — every class cell parents to `1`; every
 *         relation edge sources/targets to a class cell id.
 *   (v)   `notes[]` is an array (may be empty).
 *
 * Fixture set covers: simple class (01), members (02), visibility (03),
 * generics (04), inheritance (05), composition (06), aggregation (07),
 * interface stereotype + association (08).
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

/** Find a class vertex whose value starts with the given class name token. */
function classVertex(cells: CellInfo[], className: string): CellInfo | undefined {
  return cells.find(
    (c) =>
      c.vertex &&
      (c.style ?? '').includes('umlClass') &&
      ((c.value ?? '') === className ||
        (c.value ?? '').startsWith(`${className}\n`) ||
        (c.value ?? '').startsWith(`${className}&#10;`)),
  );
}

describe('classDiagram Mermaid → draw.io (A5)', () => {
  it('01-simple: one umlClass cell, no members', () => {
    const { xml, notes } = mermaidToDrawio(read('01-simple-class.mmd'));
    expect(xml.startsWith('<mxfile')).toBe(true);
    expect(xml).toContain('<mxGraphModel');
    expect(Array.isArray(notes)).toBe(true);
    const cells = parseCells(xml);
    const animal = classVertex(cells, 'Animal');
    expect(animal).toBeDefined();
    expect(animal?.style ?? '').toMatch(/umlClass/);
    // Parent must be the diagram root (`1`).
    expect(animal?.parent).toBe('1');
    expect(animal?.value).toBe('Animal');
  });

  it('02-class-with-members: header + member lines in value', () => {
    const { xml, notes } = mermaidToDrawio(read('02-class-with-members.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    const cells = parseCells(xml);
    const animal = classVertex(cells, 'Animal');
    expect(animal).toBeDefined();
    // Value contains the class name as the first line and members on
    // subsequent lines, joined by literal newlines (XML-escaped to &#10;).
    const decoded = (animal?.value ?? '').replace(/&#10;/g, '\n');
    expect(decoded.startsWith('Animal')).toBe(true);
    expect(decoded).toContain('+String name');
    expect(decoded).toContain('+int age');
    expect(decoded).toContain('+eat()');
  });

  it('03-visibility: all four visibility prefixes preserved verbatim', () => {
    const { xml, notes } = mermaidToDrawio(read('03-visibility.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    const cells = parseCells(xml);
    const account = classVertex(cells, 'Account');
    expect(account).toBeDefined();
    const decoded = (account?.value ?? '').replace(/&#10;/g, '\n');
    expect(decoded).toContain('+String owner');
    expect(decoded).toContain('-double balance');
    expect(decoded).toContain('#String currency');
    expect(decoded).toContain('~int internalId');
    expect(decoded).toContain('+deposit(amount)');
    expect(decoded).toContain('-recompute()');
    expect(decoded).toContain('#audit()');
    expect(decoded).toContain('~touch()');
  });

  it('04-generics: ~T~ notation preserved in class header and method params', () => {
    const { xml, notes } = mermaidToDrawio(read('04-generics.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    const cells = parseCells(xml);
    const list = classVertex(cells, 'List~T~');
    expect(list).toBeDefined();
    const decoded = (list?.value ?? '').replace(/&#10;/g, '\n');
    expect(decoded.startsWith('List~T~')).toBe(true);
    expect(decoded).toContain('+add(item: T)');
    expect(decoded).toContain('+get(index: int) T');
  });

  it('05-inheritance: <|-- emits endArrow=block edge', () => {
    const { xml, notes } = mermaidToDrawio(read('05-inheritance.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    const cells = parseCells(xml);
    const animal = classVertex(cells, 'Animal');
    const dog = classVertex(cells, 'Dog');
    expect(animal).toBeDefined();
    expect(dog).toBeDefined();
    // Mermaid `Animal <|-- Dog` reads "Dog inherits from Animal", so the
    // arrow points from Dog → Animal (the block-arrowhead end is on Animal).
    const edge = cells.find(
      (c) => c.edge && c.source === dog?.id && c.target === animal?.id,
    );
    expect(edge).toBeDefined();
    expect(edge?.style ?? '').toMatch(/endArrow=block/);
  });

  it('06-composition: *-- emits endArrow=diamondThin;endFill=1', () => {
    const { xml, notes } = mermaidToDrawio(read('06-composition.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    const cells = parseCells(xml);
    const car = classVertex(cells, 'Car');
    const engine = classVertex(cells, 'Engine');
    // Mermaid `Car *-- Engine` reads "Car is composed of Engine"; the
    // filled diamond sits on the Car (whole) end. Render the edge from
    // Engine (part) → Car (whole) with the diamond as the endArrow.
    const edge = cells.find(
      (c) => c.edge && c.source === engine?.id && c.target === car?.id,
    );
    expect(edge).toBeDefined();
    expect(edge?.style ?? '').toMatch(/endArrow=diamondThin/);
    expect(edge?.style ?? '').toMatch(/endFill=1/);
  });

  it('07-aggregation: o-- emits endArrow=diamondThin;endFill=0', () => {
    const { xml, notes } = mermaidToDrawio(read('07-aggregation.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    const cells = parseCells(xml);
    const dept = classVertex(cells, 'Department');
    const emp = classVertex(cells, 'Employee');
    const edge = cells.find(
      (c) => c.edge && c.source === emp?.id && c.target === dept?.id,
    );
    expect(edge).toBeDefined();
    expect(edge?.style ?? '').toMatch(/endArrow=diamondThin/);
    expect(edge?.style ?? '').toMatch(/endFill=0/);
  });

  it('08-interface: <<interface>> stereotype + association edge', () => {
    const { xml, notes } = mermaidToDrawio(read('08-interface.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    const cells = parseCells(xml);
    const repo = classVertex(cells, '<<interface>>') ?? classVertex(cells, 'Repository');
    // Whichever convention the value uses, the stereotype is recorded
    // on the cell as data-tw-stereotype so d2m can re-emit it.
    expect(xml).toMatch(/data-tw-stereotype="interface"/);
    // The class cell value contains the stereotype line and the class name.
    const interfaceCell = cells.find(
      (c) =>
        c.vertex &&
        (c.style ?? '').includes('umlClass') &&
        (c.value ?? '').includes('Repository'),
    );
    expect(interfaceCell).toBeDefined();
    const decoded = (interfaceCell?.value ?? '').replace(/&#10;/g, '\n');
    expect(decoded).toContain('<<interface>>');
    expect(decoded).toContain('Repository');
    expect(decoded).toContain('+save()');
    expect(decoded).toContain('+load()');
    // Association `-->` edge from UserService → Repository.
    const userService = classVertex(cells, 'UserService');
    expect(userService).toBeDefined();
    expect(repo).toBeDefined();
    const edge = cells.find(
      (c) =>
        c.edge && c.source === userService?.id && c.target === interfaceCell?.id,
    );
    expect(edge).toBeDefined();
    expect(edge?.style ?? '').toMatch(/endArrow=open/);
  });
});
