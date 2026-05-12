/**
 * architecture-beta Mermaid → draw.io converter (design D5, §K3a
 * architecture-beta row, §A5 architecture-beta row, D15 icon set).
 *
 * Phase 18 covers Mermaid's `architecture-beta` first-line token. The
 * grammar is a beta feature, pinned to Mermaid `~11.4.0` (R10).
 *
 * Grammar (per Mermaid 11.4.0 architecture-beta):
 *   `architecture-beta`                          — header.
 *   `group <id>(<iconName>)[<label>]`            — group container; both
 *                                                  `(icon)` and `[label]`
 *                                                  are optional.
 *   `service <id>(<iconName>)[<label>]`          — service node; both
 *                                                  decorations optional.
 *   `service <id>(...)[...] in <groupId>`        — assigns the service
 *                                                  to a group.
 *   `<src>:<side> -- <side>:<tgt>`               — undirected connection.
 *   `<src>:<side> --> <side>:<tgt>`              — directed connection.
 *
 * Shape mapping (§K3a architecture-beta row):
 *  - Each service → rectangle with `shape=image;image=/icons/<name>.svg`
 *    when the icon name is in `ARCHITECTURE_ICONS` (D15). Unknown icon
 *    names fall back to a generic rectangle (`rounded=0;...`) and emit
 *    a `notes[]` entry per the D15 contract; the original icon name is
 *    preserved in `data-tw-icon` so d2m can re-emit it.
 *  - Each group → swimlane container; services declared `in <group>`
 *    parent to the swimlane cell (preserves parent-child per A5 (iv)).
 *  - Connection sides (`L`/`R`/`T`/`B`) map to drawio edge
 *    entry/exit coordinates: L → (0, 0.5), R → (1, 0.5),
 *    T → (0.5, 0), B → (0.5, 1).
 *  - Directed `-->` → `endArrow=classic`; undirected `--` → `endArrow=none`.
 *
 * Round-trip metadata via `data-tw-*`:
 *  - `data-tw-id`: original Mermaid id (service or group).
 *  - `data-tw-kind`: `service` | `group`.
 *  - `data-tw-icon`: original icon name (preserved even when unknown
 *    and fell back to a generic rectangle).
 *  - `data-tw-side-from` / `data-tw-side-to`: connection side letters.
 *  - `data-tw-direction`: `--` or `-->`.
 */

import type { ConversionResult } from '../registry';
import { isKnownIcon } from './icons';

// ─── parsed IR ──────────────────────────────────────────────────────────────

type Side = 'L' | 'R' | 'T' | 'B';

interface ParsedNode {
  /** Internal cell id assigned during emission. */
  internalId: string;
  /** Mermaid id (e.g. `web`, `api`). */
  id: string;
  /** Display label (`[Label]` clause; falls back to id when absent). */
  label: string;
  /** Icon name as written in the source (may be empty when no `(icon)`). */
  iconName: string;
  /** Whether `iconName` is in the static icon set. */
  iconKnown: boolean;
  /** `service` or `group`. */
  kind: 'service' | 'group';
  /** Group id this node belongs to (services only). */
  inGroup: string | null;
}

interface ParsedConnection {
  source: string;
  target: string;
  sideFrom: Side;
  sideTo: Side;
  /** `--` (undirected) or `-->` (directed). */
  direction: '--' | '-->';
}

interface Parsed {
  nodes: ParsedNode[];
  connections: ParsedConnection[];
  notes: string[];
}

// ─── side coordinate map (§K3a architecture-beta) ───────────────────────────

interface Coord {
  x: number;
  y: number;
}

const SIDE_COORD: Record<Side, Coord> = {
  L: { x: 0, y: 0.5 },
  R: { x: 1, y: 0.5 },
  T: { x: 0.5, y: 0 },
  B: { x: 0.5, y: 1 },
};

// ─── line parser ────────────────────────────────────────────────────────────

/**
 * Parse a node declaration line: `service id(icon)[Label]` or
 * `group id(icon)[Label]`, optionally with `in groupId` suffix (services
 * only). Returns null if the line is not a node declaration.
 */
function parseNodeLine(
  line: string,
): {
  kind: 'service' | 'group';
  id: string;
  iconName: string;
  label: string;
  inGroup: string | null;
} | null {
  // Match `service` or `group` keyword, then id, optional (icon), optional [label], optional `in groupId`.
  const m = /^(service|group)\s+([A-Za-z0-9_-]+)(?:\(([^)]*)\))?(?:\[([^\]]*)\])?(?:\s+in\s+([A-Za-z0-9_-]+))?\s*$/.exec(
    line,
  );
  if (!m) return null;
  const kind = m[1] as 'service' | 'group';
  const id = m[2];
  const iconName = (m[3] ?? '').trim();
  const label = (m[4] ?? '').trim();
  const inGroup = m[5] ?? null;
  if (kind === 'group' && inGroup !== null) {
    // `group X in Y` is not part of v1 grammar — drop the `in` and let
    // the caller add a note via the unknown-line fallback. We accept it
    // syntactically so the parser is permissive.
    return { kind, id, iconName, label, inGroup: null };
  }
  return { kind, id, iconName, label, inGroup };
}

/**
 * Parse a connection line: `<src>:<side> -- <side>:<tgt>` (undirected)
 * or `<src>:<side> --> <side>:<tgt>` (directed). Returns null when the
 * line is not a connection.
 */
function parseConnectionLine(
  line: string,
): { source: string; sideFrom: Side; sideTo: Side; target: string; direction: '--' | '-->' } | null {
  // Directed first so `-->` is preferred over `--` when both could match.
  const directed = /^([A-Za-z0-9_-]+):([LRTB])\s*-->\s*([LRTB]):([A-Za-z0-9_-]+)\s*$/.exec(line);
  if (directed) {
    return {
      source: directed[1],
      sideFrom: directed[2] as Side,
      sideTo: directed[3] as Side,
      target: directed[4],
      direction: '-->',
    };
  }
  const undirected = /^([A-Za-z0-9_-]+):([LRTB])\s*--\s*([LRTB]):([A-Za-z0-9_-]+)\s*$/.exec(line);
  if (undirected) {
    return {
      source: undirected[1],
      sideFrom: undirected[2] as Side,
      sideTo: undirected[3] as Side,
      target: undirected[4],
      direction: '--',
    };
  }
  return null;
}

function parseMermaid(text: string): Parsed {
  const notes: string[] = [];
  const nodes: ParsedNode[] = [];
  const connections: ParsedConnection[] = [];
  let nextCellId = 2; // 0 + 1 reserved for diagram root.

  function newCellId(): string {
    const id = String(nextCellId);
    nextCellId += 1;
    return id;
  }

  const rawLines = text.split(/\r?\n/);
  let headerSeen = false;
  for (const raw of rawLines) {
    const line = raw.trim();
    if (line.length === 0) continue;
    if (line.startsWith('%%')) continue;
    if (!headerSeen) {
      if (line === 'architecture-beta' || line.startsWith('architecture-beta')) {
        headerSeen = true;
        continue;
      }
      // Missing header — note and continue parsing from this line.
      notes.push(`expected 'architecture-beta' header, got: ${line}`);
      headerSeen = true;
    }

    const nodeDecl = parseNodeLine(line);
    if (nodeDecl !== null) {
      const iconKnown = nodeDecl.iconName.length > 0 && isKnownIcon(nodeDecl.iconName);
      if (nodeDecl.iconName.length > 0 && !iconKnown) {
        notes.push(`unknown icon '${nodeDecl.iconName}' on ${nodeDecl.kind} '${nodeDecl.id}'; falling back to generic rectangle`);
      }
      const label = nodeDecl.label.length > 0 ? nodeDecl.label : nodeDecl.id;
      nodes.push({
        internalId: newCellId(),
        id: nodeDecl.id,
        label,
        iconName: nodeDecl.iconName,
        iconKnown,
        kind: nodeDecl.kind,
        inGroup: nodeDecl.inGroup,
      });
      continue;
    }

    const conn = parseConnectionLine(line);
    if (conn !== null) {
      connections.push({
        source: conn.source,
        target: conn.target,
        sideFrom: conn.sideFrom,
        sideTo: conn.sideTo,
        direction: conn.direction,
      });
      continue;
    }

    notes.push(`unrecognised architecture-beta line dropped: ${line}`);
  }

  return { nodes, connections, notes };
}

// ─── geometry ───────────────────────────────────────────────────────────────

const NODE_W = 80;
const NODE_H = 80;
const NODE_GAP_X = 60;
const GROUP_PAD_X = 20;
const GROUP_PAD_Y = 40;

interface Geom {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Lay out nodes deterministically. Top-level (services not in a group +
 * groups) flow left-to-right at y=0. Each group's interior children
 * flow left-to-right inside the group, in declaration order.
 */
function layout(parsed: Parsed): Map<string, Geom> {
  const out = new Map<string, Geom>();

  // Bucket children by their group id (top-level vs each group).
  const childrenByGroup = new Map<string, ParsedNode[]>();
  childrenByGroup.set('__TOP__', []);
  for (const n of parsed.nodes) {
    if (n.kind === 'group') {
      childrenByGroup.set(n.id, []);
    }
  }
  for (const n of parsed.nodes) {
    if (n.kind === 'service' && n.inGroup !== null && childrenByGroup.has(n.inGroup)) {
      childrenByGroup.get(n.inGroup)!.push(n);
    } else if (n.kind === 'service' && n.inGroup === null) {
      childrenByGroup.get('__TOP__')!.push(n);
    }
  }

  // Position groups first to determine their sizes (which depend on
  // child count), then assemble the top-level flow.
  const groupGeom = new Map<string, Geom>();
  for (const n of parsed.nodes) {
    if (n.kind !== 'group') continue;
    const kids = childrenByGroup.get(n.id) ?? [];
    const innerW = Math.max(NODE_W, kids.length * NODE_W + Math.max(0, kids.length - 1) * NODE_GAP_X);
    const innerH = NODE_H;
    const w = innerW + GROUP_PAD_X * 2;
    const h = innerH + GROUP_PAD_Y + GROUP_PAD_X;
    groupGeom.set(n.id, { x: 0, y: 0, w, h });
    // Place children at container-relative coords inside the swimlane.
    for (let i = 0; i < kids.length; i++) {
      const cx = GROUP_PAD_X + i * (NODE_W + NODE_GAP_X);
      const cy = GROUP_PAD_Y;
      out.set(kids[i].internalId, { x: cx, y: cy, w: NODE_W, h: NODE_H });
    }
  }

  // Top-level flow: emit declared order (services-without-group + groups).
  let cursorX = 0;
  for (const n of parsed.nodes) {
    if (n.kind === 'group') {
      const g = groupGeom.get(n.id)!;
      out.set(n.internalId, { x: cursorX, y: 0, w: g.w, h: g.h });
      cursorX += g.w + NODE_GAP_X;
    } else if (n.kind === 'service' && n.inGroup === null) {
      out.set(n.internalId, { x: cursorX, y: 0, w: NODE_W, h: NODE_H });
      cursorX += NODE_W + NODE_GAP_X;
    }
  }

  return out;
}

// ─── XML emission ───────────────────────────────────────────────────────────

const GROUP_STYLE =
  'swimlane;html=1;startSize=24;horizontal=1;whiteSpace=wrap;fillColor=#f5f5f5;strokeColor=#666666;fontStyle=1;';
const FALLBACK_NODE_STYLE =
  'rounded=0;whiteSpace=wrap;html=1;fillColor=#dae8fc;strokeColor=#6c8ebf;';

function serviceImageStyle(iconName: string): string {
  // Image overlay: drawio renders the SVG at /icons/<name>.svg with the
  // label below. `verticalLabelPosition=bottom;align=center;` is the
  // standard layout for icon shapes (general mxgraph convention).
  return `shape=image;html=1;labelBackgroundColor=#ffffff;image=/icons/${iconName}.svg;verticalLabelPosition=bottom;verticalAlign=top;align=center;`;
}

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/\n/g, '&#10;');
}

export function mermaidToDrawio(text: string): ConversionResult {
  const parsed = parseMermaid(text);
  const geomById = layout(parsed);

  const cells: string[] = [];
  cells.push('<mxCell id="0" />');
  cells.push('<mxCell id="1" parent="0" />');

  // Emit groups first so service cells can reference their parent id.
  const internalIdByMermaidId = new Map<string, string>();
  for (const n of parsed.nodes) {
    internalIdByMermaidId.set(n.id, n.internalId);
  }

  function emit(n: ParsedNode): void {
    const geom = geomById.get(n.internalId);
    if (geom === undefined) return;
    const parentRef =
      n.kind === 'service' && n.inGroup !== null
        ? internalIdByMermaidId.get(n.inGroup) ?? '1'
        : '1';
    let style: string;
    if (n.kind === 'group') {
      style = GROUP_STYLE;
    } else if (n.iconName.length > 0 && n.iconKnown) {
      style = serviceImageStyle(n.iconName);
    } else {
      // Unknown or absent icon → fallback rectangle.
      style = FALLBACK_NODE_STYLE;
    }
    const value = xmlEscape(n.label);
    const idAttr = ` data-tw-id="${xmlEscape(n.id)}"`;
    const kindAttr = ` data-tw-kind="${n.kind}"`;
    const iconAttr = n.iconName.length > 0 ? ` data-tw-icon="${xmlEscape(n.iconName)}"` : '';
    cells.push(
      `<mxCell id="${n.internalId}" value="${value}" style="${style}" vertex="1" parent="${parentRef}"${idAttr}${kindAttr}${iconAttr}>` +
        `<mxGeometry x="${geom.x}" y="${geom.y}" width="${geom.w}" height="${geom.h}" as="geometry"/>` +
        `</mxCell>`,
    );
  }

  // Emit groups first (so parent ids exist before children); then top-
  // level services; then in-group services.
  for (const n of parsed.nodes) {
    if (n.kind === 'group') emit(n);
  }
  for (const n of parsed.nodes) {
    if (n.kind === 'service' && n.inGroup === null) emit(n);
  }
  for (const n of parsed.nodes) {
    if (n.kind === 'service' && n.inGroup !== null) emit(n);
  }

  // Edges.
  let nextEdgeId = 10000;
  for (const conn of parsed.connections) {
    const src = internalIdByMermaidId.get(conn.source);
    const tgt = internalIdByMermaidId.get(conn.target);
    if (src === undefined || tgt === undefined) {
      parsed.notes.push(
        `connection references missing node: ${conn.source}:${conn.sideFrom} ${conn.direction} ${conn.sideTo}:${conn.target} (dropped)`,
      );
      continue;
    }
    const exit = SIDE_COORD[conn.sideFrom];
    const entry = SIDE_COORD[conn.sideTo];
    const arrow = conn.direction === '-->' ? 'classic' : 'none';
    const edgeStyle =
      `endArrow=${arrow};html=1;rounded=0;` +
      `exitX=${exit.x};exitY=${exit.y};exitDx=0;exitDy=0;` +
      `entryX=${entry.x};entryY=${entry.y};entryDx=0;entryDy=0;`;
    const edgeId = `e${nextEdgeId++}`;
    cells.push(
      `<mxCell id="${edgeId}" value="" style="${edgeStyle}" edge="1" parent="1" source="${src}" target="${tgt}"` +
        ` data-tw-side-from="${conn.sideFrom}" data-tw-side-to="${conn.sideTo}" data-tw-direction="${conn.direction}">` +
        `<mxGeometry relative="1" as="geometry"/>` +
        `</mxCell>`,
    );
  }

  const xml =
    `<mxfile host="thousand-words">` +
    `<diagram id="architectureBetaDiagram" name="ArchitectureBeta">` +
    `<mxGraphModel dx="800" dy="600" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1">` +
    `<root>` +
    cells.join('') +
    `</root>` +
    `</mxGraphModel>` +
    `</diagram>` +
    `</mxfile>`;

  return { xml, notes: parsed.notes };
}
