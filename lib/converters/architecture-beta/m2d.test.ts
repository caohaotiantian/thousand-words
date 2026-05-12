/**
 * Acceptance A5 (architecture-beta row) — Mermaid → draw.io conversion.
 *
 * Phase 18 covers Mermaid `architecture-beta` per design §K3a
 * architecture-beta row (rectangles with icon overlay
 * `shape=image;image=/icons/<name>.svg;...`; groups as containers;
 * connection sides map to drawio entry/exit coordinates) and §A5
 * architecture-beta row (≥4 fixtures: services, groups, connections,
 * icons; including the unknown-icon fallback). Beta grammar is pinned
 * to Mermaid `~11.4.0` per design §5 (R10).
 *
 * Per A5 (i)-(v) per fixture:
 *  (i)   produced XML is well-formed (starts with `<mxfile>`, contains
 *        `<mxGraphModel>`).
 *  (ii)  expected cell `id`/`vertex`/`edge`/`source`/`target` attrs;
 *        services are image-overlay rectangles, groups are swimlane
 *        containers, connections are edges with entry/exit coords.
 *  (iii) expected `value` text (HTML-decoded) — the label from the
 *        `[Label]` clause (id when no clause).
 *  (iv)  parent-child preserved — every service `in <group>` parents to
 *        the group's swimlane cell.
 *  (v)   `notes[]` is an array (may be empty; non-empty for the
 *        unknown-icon fixture per D15 fallback contract).
 *
 * The unknown-icon fallback (fixture 04) MUST:
 *  - place an entry in `notes[]` mentioning the unknown icon name;
 *  - emit the cell with a generic rectangle style (no `shape=image;`).
 *  - retain `data-tw-icon` set to the original (unknown) icon name so
 *    d2m can re-emit the user's choice on the round trip.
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
  twKind: string | null;
  twIcon: string | null;
  twSideFrom: string | null;
  twSideTo: string | null;
  twDirection: string | null;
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
    twKind: c.getAttribute('data-tw-kind') ?? null,
    twIcon: c.getAttribute('data-tw-icon') ?? null,
    twSideFrom: c.getAttribute('data-tw-side-from') ?? null,
    twSideTo: c.getAttribute('data-tw-side-to') ?? null,
    twDirection: c.getAttribute('data-tw-direction') ?? null,
  }));
}

function byTwId(cells: CellInfo[], id: string): CellInfo | undefined {
  return cells.find((c) => c.twId === id);
}

describe('architecture-beta Mermaid → draw.io (A5)', () => {
  it('01-simple-service: 2 services + 1 undirected connection', () => {
    const { xml, notes } = mermaidToDrawio(read('01-simple-service.mmd'));
    expect(xml.startsWith('<mxfile')).toBe(true);
    expect(xml).toContain('<mxGraphModel');
    expect(Array.isArray(notes)).toBe(true);
    expect(notes).toEqual([]);

    const cells = parseCells(xml);
    const web = byTwId(cells, 'web');
    const db = byTwId(cells, 'db');
    expect(web).toBeDefined();
    expect(db).toBeDefined();

    // Service cells use the image-overlay style with /icons/<name>.svg.
    expect(web?.value).toBe('Web Server');
    expect(db?.value).toBe('Database');
    expect(web?.style ?? '').toMatch(/shape=image/);
    expect(web?.style ?? '').toContain('/icons/server.svg');
    expect(db?.style ?? '').toMatch(/shape=image/);
    expect(db?.style ?? '').toContain('/icons/database.svg');
    expect(web?.twKind).toBe('service');
    expect(db?.twKind).toBe('service');
    expect(web?.twIcon).toBe('server');
    expect(db?.twIcon).toBe('database');
    // Both services parent to the diagram root (no group).
    expect(web?.parent).toBe('1');
    expect(db?.parent).toBe('1');

    // One undirected edge from web:R to db:L (R = (1, 0.5), L = (0, 0.5)).
    const edges = cells.filter((c) => c.edge);
    expect(edges.length).toBe(1);
    const e = edges[0];
    expect(e.source).toBe(web?.id);
    expect(e.target).toBe(db?.id);
    expect(e.style ?? '').toMatch(/endArrow=none/);
    expect(e.style ?? '').toContain('exitX=1');
    expect(e.style ?? '').toContain('exitY=0.5');
    expect(e.style ?? '').toContain('entryX=0');
    expect(e.style ?? '').toContain('entryY=0.5');
    expect(e.twSideFrom).toBe('R');
    expect(e.twSideTo).toBe('L');
    expect(e.twDirection).toBe('--');
  });

  it('02-group: group with 2 services parented inside it', () => {
    const { xml, notes } = mermaidToDrawio(read('02-group.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    expect(notes).toEqual([]);

    const cells = parseCells(xml);
    const api = byTwId(cells, 'api');
    const db = byTwId(cells, 'db');
    const cache1 = byTwId(cells, 'cache1');
    expect(api).toBeDefined();
    expect(db).toBeDefined();
    expect(cache1).toBeDefined();

    // The group is a swimlane container (A5 (iv) parent-child).
    expect(api?.twKind).toBe('group');
    expect(api?.twIcon).toBe('cloud');
    expect(api?.style ?? '').toMatch(/swimlane/);
    expect(api?.value).toBe('API Layer');
    expect(api?.parent).toBe('1');

    // Services parented to the swimlane.
    expect(db?.parent).toBe(api?.id);
    expect(cache1?.parent).toBe(api?.id);
    expect(db?.twKind).toBe('service');
    expect(cache1?.twKind).toBe('service');
    expect(db?.style ?? '').toContain('/icons/database.svg');
    expect(cache1?.style ?? '').toContain('/icons/cache.svg');
    expect(db?.value).toBe('Database');
    expect(cache1?.value).toBe('Cache');

    // One connection between the two services.
    const edges = cells.filter((c) => c.edge);
    expect(edges.length).toBe(1);
    expect(edges[0].source).toBe(db?.id);
    expect(edges[0].target).toBe(cache1?.id);
    expect(edges[0].style ?? '').toMatch(/endArrow=none/);
  });

  it('03-arrow-connection: directed --> arrow', () => {
    const { xml, notes } = mermaidToDrawio(read('03-arrow-connection.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    expect(notes).toEqual([]);

    const cells = parseCells(xml);
    const client = byTwId(cells, 'client');
    const api = byTwId(cells, 'api');
    expect(client).toBeDefined();
    expect(api).toBeDefined();
    expect(client?.twIcon).toBe('internet');
    expect(api?.twIcon).toBe('service');
    expect(client?.style ?? '').toContain('/icons/internet.svg');
    expect(api?.style ?? '').toContain('/icons/service.svg');

    const edges = cells.filter((c) => c.edge);
    expect(edges.length).toBe(1);
    const e = edges[0];
    expect(e.source).toBe(client?.id);
    expect(e.target).toBe(api?.id);
    // Directed: endArrow=classic for -->.
    expect(e.style ?? '').toMatch(/endArrow=classic/);
    expect(e.twDirection).toBe('-->');
    expect(e.twSideFrom).toBe('R');
    expect(e.twSideTo).toBe('L');
  });

  it('04-unknown-icon: unknown icon name falls back to generic rectangle and emits a note', () => {
    const { xml, notes } = mermaidToDrawio(read('04-unknown-icon.mmd'));
    expect(xml.startsWith('<mxfile')).toBe(true);
    expect(Array.isArray(notes)).toBe(true);
    // D15: unknown icon names emit a notes[] entry mentioning the name.
    expect(notes.length).toBeGreaterThan(0);
    expect(notes.some((n) => n.includes('unknownIconName'))).toBe(true);
    expect(notes.some((n) => /unknown icon/i.test(n))).toBe(true);

    const cells = parseCells(xml);
    const foo = byTwId(cells, 'foo');
    const bar = byTwId(cells, 'bar');
    expect(foo).toBeDefined();
    expect(bar).toBeDefined();

    // foo (unknown icon) falls back to a generic rectangle, NOT an image.
    expect(foo?.style ?? '').not.toMatch(/shape=image/);
    expect(foo?.style ?? '').toMatch(/rounded=0/);
    // bar (known icon `server`) uses the image overlay normally.
    expect(bar?.style ?? '').toMatch(/shape=image/);
    expect(bar?.style ?? '').toContain('/icons/server.svg');

    // The original icon name MUST be preserved via data-tw-icon so d2m
    // can re-emit `service foo(unknownIconName)[Foo]` on the round trip.
    expect(foo?.twIcon).toBe('unknownIconName');
    expect(foo?.value).toBe('Foo');
    expect(bar?.twIcon).toBe('server');
  });
});
