/**
 * C4 family Mermaid → draw.io converter (design D5, §3 c4 shape library,
 * §K3a C4 row, §A5 C4 row).
 *
 * Phase 14 covers the five Mermaid C4 first-line tokens (`C4Context`,
 * `C4Container`, `C4Component`, `C4Dynamic`, `C4Deployment`) in a single
 * converter folder per the implementation document. Internal dispatch
 * keys off the first non-blank line, which selects the active variant
 * for round-trip recovery — every other construct is handled uniformly
 * because Mermaid's C4 macros (`Person`, `System`, `Container`, `Rel`,
 * `System_Boundary`, `Deployment_Node`, ...) reuse the same surface
 * syntax across variants.
 *
 * Parsing strategy: hand-rolled, like Phases 7/10/11/12/13. Mermaid's
 * C4 grammar is brace-delimited (boundaries / deployment nodes are
 * `Construct(id, ...) { ... }`) but its argument lists are flat and
 * comma-separated.
 *
 * Construct → shape mapping (§K3a C4 row):
 *  - `Person(id, label, desc?)`           → `shape=mxgraph.c4.person`
 *  - `Person_Ext(id, label, desc?)`       → `shape=mxgraph.c4.person` (with
 *                                            data-tw-c4-kind='Person_Ext'
 *                                            preserving the original macro)
 *  - `System(id, label, desc?)`           → `shape=mxgraph.c4.softwareSystem`
 *  - `System_Ext(id, label, desc?)`       → same; data-tw-c4-kind preserved
 *  - `SystemDb(id, label, desc?)`         → same; data-tw-c4-kind preserved
 *  - `Container(id, label, tech, desc?)`  → `shape=mxgraph.c4.container`
 *  - `ContainerDb(id, label, tech, desc?)` → same; kind preserved
 *  - `Component(id, label, tech, desc?)`  → `shape=mxgraph.c4.component`
 *  - `ComponentDb(id, label, tech, desc?)` → same; kind preserved
 *  - `System_Boundary(id, label) { ... }` → swimlane container with c4
 *                                            styling; children parent to it
 *  - `Container_Boundary(id, label) {...}` → same; kind preserved
 *  - `Deployment_Node(id, label, ...) {...}` → swimlane container; children
 *                                            parent to it; kind preserved
 *  - `Rel(from, to, label, tech?)`        → directed edge with `value=label`
 *  - `BiRel(from, to, label, tech?)`      → edge with `startArrow=classic`
 *                                            for the bidirectional case;
 *                                            kind preserved on the edge
 *
 * Variant marker round-trip: the first-line token (`C4Context`,
 * `C4Container`, `C4Component`, `C4Dynamic`, `C4Deployment`) is
 * recorded as an XML comment `<!-- tw:c4-variant=<variant> -->` placed
 * inside the diagram body. The d2m converter scans for this comment to
 * recover the variant when re-emitting Mermaid. If a downstream tool
 * ever strips the comment, d2m falls back to `C4Context` (the most
 * inclusive variant) — see d2m.ts for the recovery logic.
 *
 * Round-trip metadata via `data-tw-*`:
 *  - `data-tw-id`: original Mermaid identifier (so d2m can re-emit it).
 *  - `data-tw-c4-kind`: original C4 macro name (`Person` | `Person_Ext`
 *    | `System` | `System_Ext` | `SystemDb` | `Container` | `ContainerDb`
 *    | `Component` | `ComponentDb` | `System_Boundary` |
 *    `Container_Boundary` | `Deployment_Node`). Preserving the macro
 *    avoids ambiguous reverse mapping when several macros share a shape.
 *  - `data-tw-c4-tech`: technology field for `Container` / `Component`
 *    macros (the 3rd positional argument). Stored separately so the
 *    cell `value` can be edited freely in drawio without losing the
 *    structured C4 tuple.
 *  - `data-tw-c4-desc`: description field (last positional argument).
 *  - `data-tw-c4-rel-kind` on edges: `Rel` | `BiRel` | `Rel_Back` etc.,
 *    preserving the original Rel macro.
 *  - `data-tw-c4-rel-tech` on edges: optional 4th-argument tech string.
 */

import type { ConversionResult } from '../registry';

// ─── parsed-IR types ────────────────────────────────────────────────────────

/** The C4 family variant — controls the first-line token only. */
type Variant = 'Context' | 'Container' | 'Component' | 'Dynamic' | 'Deployment';

type ShapeKind =
  | 'Person'
  | 'Person_Ext'
  | 'System'
  | 'System_Ext'
  | 'SystemDb'
  | 'Container'
  | 'ContainerDb'
  | 'Component'
  | 'ComponentDb'
  | 'System_Boundary'
  | 'Container_Boundary'
  | 'Deployment_Node';

type RelKind = 'Rel' | 'BiRel' | 'Rel_Back' | 'Rel_Up' | 'Rel_Down' | 'Rel_Left' | 'Rel_Right';

const SHAPE_KIND_SET: ReadonlySet<ShapeKind> = new Set<ShapeKind>([
  'Person',
  'Person_Ext',
  'System',
  'System_Ext',
  'SystemDb',
  'Container',
  'ContainerDb',
  'Component',
  'ComponentDb',
  'System_Boundary',
  'Container_Boundary',
  'Deployment_Node',
]);

const REL_KIND_SET: ReadonlySet<RelKind> = new Set<RelKind>([
  'Rel',
  'BiRel',
  'Rel_Back',
  'Rel_Up',
  'Rel_Down',
  'Rel_Left',
  'Rel_Right',
]);

function isShapeKind(s: string): s is ShapeKind {
  return (SHAPE_KIND_SET as ReadonlySet<string>).has(s);
}
function isRelKind(s: string): s is RelKind {
  return (REL_KIND_SET as ReadonlySet<string>).has(s);
}

interface C4Node {
  /** Internal cell id (assigned in emission order). */
  internalId: string;
  /** Mermaid identifier as written. */
  mermaidId: string;
  kind: ShapeKind;
  /** Display label (the 2nd positional arg). */
  label: string;
  /** Optional technology / 3rd positional arg (Container/Component). */
  tech: string;
  /** Optional description / last positional arg. */
  desc: string;
  /** Parent container internal id, or null for top-level. */
  parentInternalId: string | null;
  /** Children (only meaningful for boundary / deployment nodes). */
  children: C4Node[];
}

interface C4Relation {
  kind: RelKind;
  from: string;
  to: string;
  label: string;
  tech: string;
  /** Parent container scope (null = top-level). */
  parentInternalId: string | null;
}

interface Parsed {
  variant: Variant;
  topNodes: C4Node[];
  relations: C4Relation[];
  notes: string[];
}

// ─── parser ─────────────────────────────────────────────────────────────────

const VARIANT_BY_TOKEN: Record<string, Variant> = {
  C4Context: 'Context',
  C4Container: 'Container',
  C4Component: 'Component',
  C4Dynamic: 'Dynamic',
  C4Deployment: 'Deployment',
};

/**
 * Split a comma-separated argument list, respecting quoted strings. The
 * C4 macros accept argument syntax like
 *   `Container(web, "Web App", "Tech", "Desc")`
 * where any positional arg may be quoted or bare. Returns the args with
 * surrounding double quotes stripped and whitespace trimmed.
 */
function splitArgs(s: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuote = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '"') {
      inQuote = !inQuote;
      continue;
    }
    if (ch === ',' && !inQuote) {
      out.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.length > 0 || out.length > 0) out.push(cur.trim());
  return out;
}

/**
 * Match a construct line of the form `Name(arg1, arg2, ...)` optionally
 * followed by `{` (boundary open). Returns null if the line doesn't
 * match.
 */
const CONSTRUCT_RE = /^([A-Za-z_][A-Za-z0-9_]*)\(([^)]*)\)\s*(\{)?\s*$/;

function parseMermaid(text: string): Parsed {
  const notes: string[] = [];
  const lines = text.split(/\r?\n/).map((l) => l.trim());

  // Detect the first non-blank, non-comment line: that is the variant
  // token. Default to `Context` if absent so we still produce a
  // well-formed diagram for malformed input.
  let variant: Variant = 'Context';
  let headerSeen = false;
  for (const l of lines) {
    if (l.length === 0 || l.startsWith('%%')) continue;
    const v = VARIANT_BY_TOKEN[l];
    if (v !== undefined) {
      variant = v;
      headerSeen = true;
    } else if (!headerSeen) {
      notes.push(`expected C4 first-line token, got: ${l}`);
    }
    break;
  }

  let nextInternal = 2;
  function newInternalId(): string {
    const id = String(nextInternal);
    nextInternal += 1;
    return id;
  }

  const topNodes: C4Node[] = [];
  const relations: C4Relation[] = [];
  const nodeByMermaidId = new Map<string, C4Node>();

  function pushNode(
    node: C4Node,
    parentChildren: C4Node[] | null,
  ): void {
    if (parentChildren !== null) {
      parentChildren.push(node);
    } else {
      topNodes.push(node);
    }
    nodeByMermaidId.set(node.mermaidId, node);
  }

  /**
   * Walk lines starting at `startIdx` within a scope. The scope is
   * either top-level (parent null) or inside a boundary block opened
   * earlier. Returns the index AFTER the closing `}` of the scope (or
   * end-of-input for the top scope).
   */
  function processScope(
    startIdx: number,
    parentInternalId: string | null,
    parentChildren: C4Node[] | null,
  ): number {
    let i = startIdx;
    while (i < lines.length) {
      const raw = lines[i];
      i++;
      if (raw.length === 0) continue;
      if (raw.startsWith('%%')) continue;
      if (raw === '}') return i;
      // Skip the variant header at top scope (already consumed).
      if (parentInternalId === null && VARIANT_BY_TOKEN[raw] !== undefined) continue;

      const m = CONSTRUCT_RE.exec(raw);
      if (!m) {
        notes.push(`unrecognised line: ${raw}`);
        continue;
      }
      const name = m[1];
      const args = splitArgs(m[2]);
      const isBlockOpen = m[3] === '{';

      if (isRelKind(name)) {
        // Rel(from, to, label, tech?)
        const [from, to, label, tech] = [
          args[0] ?? '',
          args[1] ?? '',
          args[2] ?? '',
          args[3] ?? '',
        ];
        relations.push({
          kind: name,
          from,
          to,
          label,
          tech,
          parentInternalId,
        });
        continue;
      }

      if (!isShapeKind(name)) {
        notes.push(`unrecognised C4 construct: ${name}`);
        continue;
      }

      // Shape macro. Argument layout depends on the kind:
      //  Person / Person_Ext / System / System_Ext / SystemDb:
      //    (id, label, desc?)
      //  Container / ContainerDb / Component / ComponentDb:
      //    (id, label, tech, desc?)
      //  System_Boundary / Container_Boundary:
      //    (id, label)
      //  Deployment_Node:
      //    (id, label, tech?, desc?)
      const mermaidId = args[0] ?? '';
      const label = args[1] ?? '';
      let tech = '';
      let desc = '';
      switch (name) {
        case 'Container':
        case 'ContainerDb':
        case 'Component':
        case 'ComponentDb':
          tech = args[2] ?? '';
          desc = args[3] ?? '';
          break;
        case 'Deployment_Node':
          tech = args[2] ?? '';
          desc = args[3] ?? '';
          break;
        case 'System_Boundary':
        case 'Container_Boundary':
          // No tech/desc — just (id, label).
          break;
        default:
          // Person / Person_Ext / System / System_Ext / SystemDb.
          desc = args[2] ?? '';
          break;
      }

      const node: C4Node = {
        internalId: newInternalId(),
        mermaidId,
        kind: name,
        label,
        tech,
        desc,
        parentInternalId,
        children: [],
      };
      pushNode(node, parentChildren);

      if (isBlockOpen) {
        i = processScope(i, node.internalId, node.children);
      }
    }
    return i;
  }

  processScope(0, null, null);

  // Used to silence linting when nodeByMermaidId is referenced only via
  // the emit pass. The lookup table aids future enhancements (e.g.
  // verifying Rel endpoints).
  void nodeByMermaidId;

  return { variant, topNodes, relations, notes };
}

// ─── XML emission ───────────────────────────────────────────────────────────

const PERSON_STYLE =
  'shape=mxgraph.c4.person;align=center;html=1;whiteSpace=wrap;fillColor=#08427B;strokeColor=#073B6F;fontColor=#ffffff;';
const SOFTWARE_SYSTEM_STYLE =
  'shape=mxgraph.c4.softwareSystem;align=center;html=1;whiteSpace=wrap;fillColor=#1168BD;strokeColor=#0E5BA6;fontColor=#ffffff;';
const CONTAINER_STYLE =
  'shape=mxgraph.c4.container;align=center;html=1;whiteSpace=wrap;fillColor=#438DD5;strokeColor=#3C7FC0;fontColor=#ffffff;';
const COMPONENT_STYLE =
  'shape=mxgraph.c4.component;align=center;html=1;whiteSpace=wrap;fillColor=#85BBF0;strokeColor=#78A8D8;fontColor=#000000;';
const BOUNDARY_STYLE =
  'swimlane;html=1;whiteSpace=wrap;startSize=24;fillColor=none;strokeColor=#666666;dashed=1;fontStyle=1;';
const DEPLOYMENT_NODE_STYLE =
  'swimlane;html=1;whiteSpace=wrap;startSize=24;fillColor=none;strokeColor=#444444;fontStyle=1;';
const REL_STYLE = 'endArrow=classic;html=1;rounded=0;';
const BIREL_STYLE = 'endArrow=classic;startArrow=classic;html=1;rounded=0;';

function styleFor(kind: ShapeKind): string {
  switch (kind) {
    case 'Person':
    case 'Person_Ext':
      return PERSON_STYLE;
    case 'System':
    case 'System_Ext':
    case 'SystemDb':
      return SOFTWARE_SYSTEM_STYLE;
    case 'Container':
    case 'ContainerDb':
      return CONTAINER_STYLE;
    case 'Component':
    case 'ComponentDb':
      return COMPONENT_STYLE;
    case 'System_Boundary':
    case 'Container_Boundary':
      return BOUNDARY_STYLE;
    case 'Deployment_Node':
      return DEPLOYMENT_NODE_STYLE;
  }
}

function relStyleFor(kind: RelKind): string {
  return kind === 'BiRel' ? BIREL_STYLE : REL_STYLE;
}

function isBoundaryKind(k: ShapeKind): boolean {
  return k === 'System_Boundary' || k === 'Container_Boundary' || k === 'Deployment_Node';
}

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/\n/g, '&#10;');
}

/**
 * Build the value shown on a non-boundary C4 cell. We pack the human
 * label on the first line and (for shapes that carry tech / desc) the
 * tech in italic-looking square brackets on the second line. The
 * structured tuple is also stored separately in `data-tw-c4-*` so d2m
 * does not need to re-parse the display string.
 */
function valueFor(node: C4Node): string {
  if (isBoundaryKind(node.kind)) {
    // Boundary value renders as its label — drawio shows it in the
    // swimlane title bar.
    return node.label;
  }
  const parts: string[] = [];
  if (node.label.length > 0) parts.push(node.label);
  if (node.tech.length > 0) parts.push(`[${node.tech}]`);
  if (node.desc.length > 0) parts.push(node.desc);
  return parts.join('\n');
}

interface Geom {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Deterministic grid layout. Top-level nodes flow left-to-right at
 * y=40; boundary children flow left-to-right inside the swimlane
 * starting at relative (10, 40). A5/A6 do not assert positions — these
 * values just need to be stable per input.
 */
function layoutNodes(topNodes: C4Node[]): Map<string, Geom> {
  const out = new Map<string, Geom>();
  const PAD_X = 40;
  const PAD_Y = 40;
  const NODE_W = 200;
  const NODE_H = 120;
  const BOUNDARY_W_MIN = 280;
  const BOUNDARY_H_MIN = 200;
  const GAP_X = 60;

  function sizeOf(node: C4Node): { w: number; h: number } {
    if (isBoundaryKind(node.kind)) {
      return computeBoundarySize(node);
    }
    return { w: NODE_W, h: NODE_H };
  }

  function computeBoundarySize(node: C4Node): { w: number; h: number } {
    let cursorX = 10;
    let maxH = 0;
    for (const child of node.children) {
      const s = sizeOf(child);
      cursorX += s.w + GAP_X;
      if (s.h > maxH) maxH = s.h;
    }
    return {
      w: Math.max(BOUNDARY_W_MIN, cursorX),
      h: Math.max(BOUNDARY_H_MIN, maxH + 80),
    };
  }

  function layoutScope(nodes: C4Node[], startX: number, startY: number): void {
    let cursorX = startX;
    for (const node of nodes) {
      const s = sizeOf(node);
      out.set(node.internalId, { x: cursorX, y: startY, w: s.w, h: s.h });
      if (isBoundaryKind(node.kind)) {
        layoutScope(node.children, 10, 40);
      }
      cursorX += s.w + GAP_X;
    }
  }

  layoutScope(topNodes, PAD_X, PAD_Y);
  return out;
}

export function mermaidToDrawio(text: string): ConversionResult {
  const parsed = parseMermaid(text);
  const geomById = layoutNodes(parsed.topNodes);

  const cells: string[] = [];
  cells.push('<mxCell id="0" />');
  cells.push('<mxCell id="1" parent="0" />');

  // Internal id → mxCell id (string). For convenience we use the
  // internal id directly as the mxCell id since it's already unique.
  function cellIdFor(node: C4Node): string {
    return node.internalId;
  }

  function emitNode(node: C4Node): void {
    const parentRef = node.parentInternalId === null ? '1' : node.parentInternalId;
    const geom = geomById.get(node.internalId);
    if (geom === undefined) return;
    const value = xmlEscape(valueFor(node));
    const style = styleFor(node.kind);
    const idAttr = ` data-tw-id="${xmlEscape(node.mermaidId)}"`;
    const kindAttr = ` data-tw-c4-kind="${node.kind}"`;
    const techAttr = node.tech.length > 0 ? ` data-tw-c4-tech="${xmlEscape(node.tech)}"` : '';
    const descAttr = node.desc.length > 0 ? ` data-tw-c4-desc="${xmlEscape(node.desc)}"` : '';
    cells.push(
      `<mxCell id="${cellIdFor(node)}" value="${value}" style="${style}" vertex="1" parent="${parentRef}"${idAttr}${kindAttr}${techAttr}${descAttr}>` +
        `<mxGeometry x="${geom.x}" y="${geom.y}" width="${geom.w}" height="${geom.h}" as="geometry"/>` +
        `</mxCell>`,
    );
    for (const child of node.children) emitNode(child);
  }

  for (const node of parsed.topNodes) emitNode(node);

  // Edges (relations). We resolve the Mermaid endpoint id back to the
  // internal cell id; missing endpoints are surfaced as notes.
  const nodeByMermaidId = new Map<string, C4Node>();
  function indexNode(n: C4Node): void {
    nodeByMermaidId.set(n.mermaidId, n);
    for (const c of n.children) indexNode(c);
  }
  for (const n of parsed.topNodes) indexNode(n);

  let nextEdgeId = 10000;
  for (const rel of parsed.relations) {
    const src = nodeByMermaidId.get(rel.from);
    const tgt = nodeByMermaidId.get(rel.to);
    if (src === undefined || tgt === undefined) {
      parsed.notes.push(
        `Rel references missing endpoint: ${rel.from} → ${rel.to} (dropped)`,
      );
      continue;
    }
    const edgeId = `e${nextEdgeId++}`;
    const parentRef = rel.parentInternalId === null ? '1' : rel.parentInternalId;
    const style = relStyleFor(rel.kind);
    const labelAttr = `value="${xmlEscape(rel.label)}"`;
    const techAttr = rel.tech.length > 0 ? ` data-tw-c4-rel-tech="${xmlEscape(rel.tech)}"` : '';
    cells.push(
      `<mxCell id="${edgeId}" ${labelAttr} style="${style}" edge="1" parent="${parentRef}" source="${src.internalId}" target="${tgt.internalId}" data-tw-c4-rel-kind="${rel.kind}"${techAttr}>` +
        `<mxGeometry relative="1" as="geometry"/>` +
        `</mxCell>`,
    );
  }

  // Variant marker — preserved as an XML comment inside the diagram
  // body so d2m can recover the original first-line token. We use a
  // comment rather than a hidden cell to keep the payload tiny and
  // visible in raw XML view.
  const xml =
    `<mxfile host="thousand-words">` +
    `<diagram id="c4Diagram" name="C4Diagram">` +
    `<!-- tw:c4-variant=${parsed.variant} -->` +
    `<mxGraphModel dx="800" dy="600" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1">` +
    `<root>` +
    cells.join('') +
    `</root>` +
    `</mxGraphModel>` +
    `</diagram>` +
    `</mxfile>`;

  return { xml, notes: parsed.notes };
}
