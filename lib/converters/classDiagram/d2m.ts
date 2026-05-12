/**
 * classDiagram draw.io → Mermaid converter (design D7, §K3a classDiagram
 * row).
 *
 * Parses an `<mxfile>` produced by Phase 11's `mermaidToDrawio` (or by
 * the draw.io editor after user edits) and re-emits Mermaid classDiagram
 * text.
 *
 * Strategy:
 *  - Class cells (`shape=umlClass`) → `class X { members }` blocks. The
 *    Mermaid identifier is preserved on `data-tw-id`; the cell value
 *    contains stereotype (if any), class header, and member lines.
 *  - Relation edges → relation lines. Drawio edge style tells us the
 *    relation kind:
 *        `endArrow=block`        → inheritance `<|--`
 *        `endArrow=diamondThin` + `endFill=1` → composition `*--`
 *        `endArrow=diamondThin` + `endFill=0` → aggregation `o--`
 *        `endArrow=open`         → association `-->`
 *    Source-target convention matches m2d (see m2d.ts).
 *  - Stereotype `<<interface>>` recovered from `data-tw-stereotype` if
 *    present, otherwise from the first line of the cell value.
 */

import { parse as parseHtml } from 'node-html-parser';
import type { DiagramType, ReverseConversionResult } from '../registry';

interface DrawioCell {
  id: string;
  value: string;
  style: string;
  vertex: boolean;
  edge: boolean;
  source: string | null;
  target: string | null;
  parent: string;
  twId: string | null;
  twStereotype: string | null;
  twRel: string | null;
  geomX: number;
}

type RelationKind = 'inheritance' | 'composition' | 'aggregation' | 'association';

function xmlUnescape(s: string): string {
  return s
    .replace(/&#10;/g, '\n')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function isClassShape(style: string): boolean {
  return style.includes('umlClass');
}

function classifyRelation(cell: DrawioCell): RelationKind {
  // Prefer the explicit data-tw-rel hint when present (drawio preserves
  // unknown attributes verbatim across save/load).
  switch (cell.twRel) {
    case 'inheritance':
    case 'composition':
    case 'aggregation':
    case 'association':
      return cell.twRel;
  }
  const style = cell.style;
  if (style.includes('endArrow=block')) return 'inheritance';
  if (style.includes('endArrow=diamondThin')) {
    if (style.includes('endFill=1')) return 'composition';
    if (style.includes('endFill=0')) return 'aggregation';
    return 'composition';
  }
  if (style.includes('endArrow=open')) return 'association';
  return 'association';
}

function relationArrow(kind: RelationKind): string {
  switch (kind) {
    case 'inheritance':
      return '<|--';
    case 'composition':
      return '*--';
    case 'aggregation':
      return 'o--';
    case 'association':
      return '-->';
  }
}

function readCells(xml: string): DrawioCell[] {
  const root = parseHtml(xml);
  const els = root.querySelectorAll('mxcell');
  return els.map((c) => {
    const geomEl = c.querySelector('mxgeometry');
    const numOr = (attr: string, fallback: number): number => {
      const v = geomEl?.getAttribute(attr);
      if (v === undefined || v === null) return fallback;
      const n = Number(v);
      return Number.isFinite(n) ? n : fallback;
    };
    return {
      id: c.getAttribute('id') ?? '',
      value: xmlUnescape(c.getAttribute('value') ?? ''),
      style: c.getAttribute('style') ?? '',
      vertex: c.getAttribute('vertex') === '1',
      edge: c.getAttribute('edge') === '1',
      source: c.getAttribute('source') ?? null,
      target: c.getAttribute('target') ?? null,
      parent: c.getAttribute('parent') ?? '',
      twId: c.getAttribute('data-tw-id') ?? null,
      twStereotype: c.getAttribute('data-tw-stereotype') ?? null,
      twRel: c.getAttribute('data-tw-rel') ?? null,
      geomX: numOr('x', 0),
    };
  });
}

/**
 * Parse the value of a class cell into its parts: stereotype, header,
 * members. The expected format (set by m2d) is:
 *   <<stereotype>>\n
 *   ClassName\n
 *   member1\n
 *   member2...
 * Either or both of the first two lines may be present in a drawio-
 * edited cell, so this parser is forgiving.
 */
function parseClassValue(
  value: string,
  fallbackId: string,
  twStereotype: string | null,
): { id: string; stereotype: string | null; members: string[] } {
  const lines = value.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0);
  let stereotype: string | null = twStereotype;
  let id: string | null = null;
  const members: string[] = [];
  for (const line of lines) {
    const st = /^<<\s*([^<>]+?)\s*>>$/.exec(line);
    if (st) {
      stereotype = stereotype ?? st[1].trim();
      continue;
    }
    if (id === null) {
      id = line;
      continue;
    }
    members.push(line);
  }
  return { id: id ?? fallbackId, stereotype, members };
}

export function drawioToMermaid(xml: string, type: DiagramType): ReverseConversionResult {
  void type;
  const notes: string[] = [];
  const cells = readCells(xml);

  const classCells = cells.filter((c) => c.vertex && isClassShape(c.style));
  const edgeCells = cells.filter((c) => c.edge);

  // Map drawio cell id → Mermaid identifier (data-tw-id wins; else first
  // line of value; else cell id).
  const idForCell = new Map<string, string>();
  interface ParsedClass {
    cellId: string;
    id: string;
    stereotype: string | null;
    members: string[];
    geomX: number;
  }
  const parsedClasses: ParsedClass[] = [];
  for (const cc of classCells) {
    const pv = parseClassValue(cc.value, cc.id, cc.twStereotype);
    const mid = cc.twId ?? pv.id;
    idForCell.set(cc.id, mid);
    parsedClasses.push({
      cellId: cc.id,
      id: mid,
      stereotype: pv.stereotype,
      members: pv.members,
      geomX: cc.geomX,
    });
  }

  // Order classes by their x coordinate to preserve declaration order
  // from m2d (which lays them out left-to-right).
  parsedClasses.sort((a, b) => a.geomX - b.geomX);

  const lines: string[] = ['classDiagram'];

  for (const pc of parsedClasses) {
    if (pc.stereotype === null && pc.members.length === 0) {
      lines.push(`class ${pc.id}`);
      continue;
    }
    lines.push(`class ${pc.id} {`);
    if (pc.stereotype !== null) lines.push(`<<${pc.stereotype}>>`);
    for (const m of pc.members) lines.push(m);
    lines.push('}');
  }

  for (const edge of edgeCells) {
    if (edge.source === null || edge.target === null) {
      notes.push(`edge ${edge.id} missing source/target — dropped`);
      continue;
    }
    const srcId = idForCell.get(edge.source);
    const tgtId = idForCell.get(edge.target);
    if (srcId === undefined || tgtId === undefined) {
      notes.push(`edge ${edge.id} references missing class — dropped`);
      continue;
    }
    const kind = classifyRelation(edge);
    const arrow = relationArrow(kind);
    // Reverse the edgeSourceTarget convention from m2d: for inheritance,
    // composition, aggregation the Mermaid LHS is the *target* end of
    // the drawio edge (the decorated end). For association, LHS is
    // the source.
    let left: string;
    let right: string;
    if (kind === 'association') {
      left = srcId;
      right = tgtId;
    } else {
      left = tgtId;
      right = srcId;
    }
    lines.push(`${left} ${arrow} ${right}`);
  }

  return { text: lines.join('\n'), notes };
}
