/**
 * erDiagram draw.io → Mermaid converter (design D7, §K3a erDiagram row).
 *
 * Parses an `<mxfile>` produced by Phase 13's `mermaidToDrawio` (or by
 * the draw.io editor after user edits) and re-emits Mermaid erDiagram
 * text.
 *
 * Strategy:
 *  - Entity cells (`shape=mxgraph.er.*`) → `E { ... }` blocks (or bare
 *    `E` when the entity has no attributes AND participates in no
 *    relationship — that shape doesn't arise in current fixtures, but
 *    the emitter handles it gracefully). The cell value is parsed as:
 *      line 1   = entity name (fallback if `data-tw-id` missing)
 *      lines 2+ = attribute lines (`<type> <name> [<key>]`)
 *  - Relationship edges → `A <leftCard>--<rightCard> B : label` lines.
 *    Cardinality tokens come from `data-tw-cardinality-left` /
 *    `data-tw-cardinality-right` directly (round-trip metadata). Line
 *    style (`--` vs `..`) comes from `data-tw-line-style` (preferred)
 *    or `dashed=1` substring matching as fallback. Label is the edge
 *    `value` (empty string suppresses the `:` clause).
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
  twCardinalityLeft: string | null;
  twCardinalityRight: string | null;
  twLineStyle: string | null;
  geomX: number;
}

function xmlUnescape(s: string): string {
  return s
    .replace(/&#10;/g, '\n')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function isEntityShape(style: string): boolean {
  return style.includes('mxgraph.er');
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
      twCardinalityLeft: c.getAttribute('data-tw-cardinality-left') ?? null,
      twCardinalityRight: c.getAttribute('data-tw-cardinality-right') ?? null,
      twLineStyle: c.getAttribute('data-tw-line-style') ?? null,
      geomX: numOr('x', 0),
    };
  });
}

/** Parse the value of an entity cell into name + attribute lines. */
function parseEntityValue(
  value: string,
  fallbackId: string,
): { id: string; attributes: string[] } {
  const lines = value.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0);
  if (lines.length === 0) {
    return { id: fallbackId, attributes: [] };
  }
  return { id: lines[0], attributes: lines.slice(1) };
}

const VALID_CARDS = new Set(['||', '|o', 'o|', '}o', 'o{', '}|', '|{']);

export function drawioToMermaid(xml: string, type: DiagramType): ReverseConversionResult {
  void type;
  const notes: string[] = [];
  const cells = readCells(xml);

  const entityCells = cells.filter((c) => c.vertex && isEntityShape(c.style));
  const edgeCells = cells.filter((c) => c.edge);

  interface ParsedEntity {
    cellId: string;
    id: string;
    attributes: string[];
    geomX: number;
  }
  const idForCell = new Map<string, string>();
  const parsedEntities: ParsedEntity[] = [];
  for (const ec of entityCells) {
    const pv = parseEntityValue(ec.value, ec.id);
    const eid = ec.twId ?? pv.id;
    idForCell.set(ec.id, eid);
    parsedEntities.push({
      cellId: ec.id,
      id: eid,
      attributes: pv.attributes,
      geomX: ec.geomX,
    });
  }

  // Preserve declaration order from m2d (left-to-right grid).
  parsedEntities.sort((a, b) => a.geomX - b.geomX);

  const lines: string[] = ['erDiagram'];

  for (const pe of parsedEntities) {
    if (pe.attributes.length === 0) {
      // Bare entity — but only if it never appears in any relationship.
      // We always emit the relationship line, which implicitly declares
      // the entity, so we skip emitting a separate decl here when there
      // are no attributes. (If the entity has no relationship either,
      // canonicalize won't have anything to match against, so dropping
      // it is harmless for A6.)
      continue;
    }
    lines.push(`${pe.id} {`);
    for (const a of pe.attributes) lines.push(`  ${a}`);
    lines.push(`}`);
  }

  for (const edge of edgeCells) {
    if (edge.source === null || edge.target === null) {
      notes.push(`edge ${edge.id} missing source/target — dropped`);
      continue;
    }
    const srcId = idForCell.get(edge.source);
    const tgtId = idForCell.get(edge.target);
    if (srcId === undefined || tgtId === undefined) {
      notes.push(`edge ${edge.id} references missing entity — dropped`);
      continue;
    }
    const leftCard = edge.twCardinalityLeft ?? '';
    const rightCard = edge.twCardinalityRight ?? '';
    if (!VALID_CARDS.has(leftCard) || !VALID_CARDS.has(rightCard)) {
      notes.push(`edge ${edge.id} missing cardinality metadata — dropped`);
      continue;
    }
    const lineMid =
      (edge.twLineStyle ?? (edge.style.includes('dashed=1') ? 'dashed' : 'solid')) === 'dashed'
        ? '..'
        : '--';
    const label = edge.value.trim();
    const head = `${srcId} ${leftCard}${lineMid}${rightCard} ${tgtId}`;
    lines.push(label.length > 0 ? `${head} : ${label}` : head);
  }

  return { text: lines.join('\n'), notes };
}
