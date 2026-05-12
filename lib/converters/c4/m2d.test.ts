/**
 * Acceptance A5 (C4 family row) — Mermaid → draw.io conversion.
 *
 * Phase 14 covers the five Mermaid C4 first-line tokens (`C4Context`,
 * `C4Container`, `C4Component`, `C4Dynamic`, `C4Deployment`) with a
 * single converter folder per the implementation document's Phase 14
 * row. The four fixtures span the documented C4 constructs (§A5 C4 row):
 * Person, System, Container, Component, Rel, System_Boundary, plus
 * Deployment_Node as a boundary-like container under C4Deployment.
 *
 * A5 (i)-(v) assertions per fixture:
 *  (i)   produced XML is well-formed (starts with `<mxfile>`, contains
 *        `<mxGraphModel>`).
 *  (ii)  expected cell `id`/`vertex`/`edge`/`source`/`target` attrs.
 *  (iii) expected `value` text (HTML-decoded) — Person/System/Container/
 *        Component labels (with optional second-line tech + description),
 *        Rel edge labels.
 *  (iv)  parent-child preserved — top-level cells parent to root `1`;
 *        boundary children parent to the boundary cell.
 *  (v)   `notes[]` is an array (may be empty).
 *
 * Additionally we assert the variant-marker round-trip mechanism: the
 * first-line C4 token (`C4Context`, `C4Container`, etc.) is preserved
 * as an XML comment inside the diagram so d2m can recover it.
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
  twC4Kind: string | null;
  twC4Tech: string | null;
  twC4Desc: string | null;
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
    twC4Kind: c.getAttribute('data-tw-c4-kind') ?? null,
    twC4Tech: c.getAttribute('data-tw-c4-tech') ?? null,
    twC4Desc: c.getAttribute('data-tw-c4-desc') ?? null,
  }));
}

/** Find a vertex by the original Mermaid id stored in `data-tw-id`. */
function vertexById(cells: CellInfo[], twId: string): CellInfo | undefined {
  return cells.find((c) => c.vertex && c.twId === twId);
}

/** Find a relationship edge by Mermaid source/target. */
function relEdge(cells: CellInfo[], srcTwId: string, tgtTwId: string): CellInfo | undefined {
  const src = vertexById(cells, srcTwId);
  const tgt = vertexById(cells, tgtTwId);
  if (!src || !tgt) return undefined;
  return cells.find((c) => c.edge && c.source === src.id && c.target === tgt.id);
}

describe('c4 Mermaid → draw.io (A5)', () => {
  it('01-c4context-person-system: Person + System + Rel under C4Context', () => {
    const { xml, notes } = mermaidToDrawio(read('01-c4context-person-system.mmd'));
    expect(xml.startsWith('<mxfile')).toBe(true);
    expect(xml).toContain('<mxGraphModel');
    expect(Array.isArray(notes)).toBe(true);
    // Variant-marker round-trip mechanism: an HTML comment in the diagram
    // body records which C4 first-line token spawned it.
    expect(xml).toContain('tw:c4-variant=Context');

    const cells = parseCells(xml);
    const u = vertexById(cells, 'u');
    const s = vertexById(cells, 's');
    expect(u).toBeDefined();
    expect(s).toBeDefined();
    expect(u?.style ?? '').toMatch(/mxgraph\.c4\.person/);
    expect(s?.style ?? '').toMatch(/mxgraph\.c4\.softwareSystem/);
    expect(u?.parent).toBe('1');
    expect(s?.parent).toBe('1');
    expect(u?.twC4Kind).toBe('Person');
    expect(s?.twC4Kind).toBe('System');
    // Value carries label; description preserved verbatim in data-tw-c4-desc
    // so the cell value can be edited freely in drawio without losing the
    // original C4 tuple.
    expect(u?.value).toContain('User');
    expect(u?.twC4Desc).toBe('A user');
    expect(s?.value).toContain('System');
    expect(s?.twC4Desc).toBe('Description');

    const edge = relEdge(cells, 'u', 's');
    expect(edge).toBeDefined();
    expect(edge?.value).toBe('uses');
    expect(edge?.parent).toBe('1');
  });

  it('02-c4container-with-boundary: System_Boundary wraps Container; Person + Rel siblings', () => {
    const { xml, notes } = mermaidToDrawio(read('02-c4container-with-boundary.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    expect(xml).toContain('tw:c4-variant=Container');

    const cells = parseCells(xml);
    const user = vertexById(cells, 'user');
    const boundary = vertexById(cells, 'b');
    const web = vertexById(cells, 'web');
    expect(user).toBeDefined();
    expect(boundary).toBeDefined();
    expect(web).toBeDefined();

    // Boundary is a swimlane container.
    expect(boundary?.style ?? '').toMatch(/swimlane/);
    expect(boundary?.twC4Kind).toBe('System_Boundary');
    expect(boundary?.parent).toBe('1');
    // Container shape inside the boundary.
    expect(web?.style ?? '').toMatch(/mxgraph\.c4\.container/);
    expect(web?.twC4Kind).toBe('Container');
    // Tech + desc preserved separately.
    expect(web?.twC4Tech).toBe('Tech');
    expect(web?.twC4Desc).toBe('Desc');
    // Container parents to the boundary cell.
    expect(web?.parent).toBe(boundary?.id);
    // Person is outside the boundary.
    expect(user?.style ?? '').toMatch(/mxgraph\.c4\.person/);
    expect(user?.parent).toBe('1');

    // Rel(user, web).
    const edge = relEdge(cells, 'user', 'web');
    expect(edge).toBeDefined();
    expect(edge?.value).toBe('browses');
  });

  it('03-c4component: multiple Components + Rels under C4Component', () => {
    const { xml, notes } = mermaidToDrawio(read('03-c4component.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    expect(xml).toContain('tw:c4-variant=Component');

    const cells = parseCells(xml);
    const api = vertexById(cells, 'api');
    const svc = vertexById(cells, 'svc');
    const db = vertexById(cells, 'db');
    expect(api).toBeDefined();
    expect(svc).toBeDefined();
    expect(db).toBeDefined();
    // All three are Component shapes.
    expect(api?.style ?? '').toMatch(/mxgraph\.c4\.component/);
    expect(svc?.style ?? '').toMatch(/mxgraph\.c4\.component/);
    expect(db?.style ?? '').toMatch(/mxgraph\.c4\.component/);
    expect(api?.twC4Kind).toBe('Component');
    expect(api?.twC4Tech).toBe('Java');
    expect(api?.twC4Desc).toBe('Handles requests');

    // Both Rels.
    const e1 = relEdge(cells, 'api', 'svc');
    const e2 = relEdge(cells, 'svc', 'db');
    expect(e1).toBeDefined();
    expect(e2).toBeDefined();
    expect(e1?.value).toBe('delegates');
    expect(e2?.value).toBe('reads');
  });

  it('04-c4deployment: Deployment_Node container wraps System under C4Deployment', () => {
    const { xml, notes } = mermaidToDrawio(read('04-c4deployment.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    expect(xml).toContain('tw:c4-variant=Deployment');

    const cells = parseCells(xml);
    const node = vertexById(cells, 'prod');
    const app = vertexById(cells, 's');
    expect(node).toBeDefined();
    expect(app).toBeDefined();
    expect(node?.style ?? '').toMatch(/swimlane/);
    expect(node?.twC4Kind).toBe('Deployment_Node');
    expect(node?.parent).toBe('1');
    expect(app?.twC4Kind).toBe('System');
    expect(app?.parent).toBe(node?.id);
  });
});
