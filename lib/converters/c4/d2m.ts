/**
 * C4 family draw.io → Mermaid converter (design D7, §K3a C4 row).
 *
 * Parses an `<mxfile>` produced by Phase 14's `mermaidToDrawio` (or by
 * the draw.io editor after user edits) and re-emits Mermaid C4 text
 * with the original variant first-line token.
 *
 * Variant recovery: the m2d converter embeds the source variant as an
 * XML comment `<!-- tw:c4-variant=<variant> -->` inside the diagram
 * body. We scan for that comment first. If absent (because a downstream
 * tool stripped comments), we fall back to the `type` parameter the
 * caller passed via the converter dispatch, which is the registered
 * first-line token the user was editing.
 *
 * Strategy:
 *  - Inspect each `mxCell`. Use `data-tw-c4-kind` to recover the
 *    original C4 macro name. Fall back to `style=` substring matching
 *    when the data-tw-* hint is missing (drawio editor user edits).
 *  - Boundary / Deployment_Node cells emit `Kind(id, label) { ... }`
 *    blocks; their children (vertices parented to the boundary cell)
 *    appear nested.
 *  - Other vertex cells emit `Kind(id, label, [tech,] desc)` using the
 *    structured tuple stored in `data-tw-c4-tech` / `data-tw-c4-desc`.
 *    Cell `value` is consulted only as a label fallback when
 *    `data-tw-c4-kind` is absent.
 *  - Edge cells emit `Rel(from, to, label, tech?)` using
 *    `data-tw-c4-rel-kind` for the macro name and the edge value for
 *    the label. Rel emission preserves the order in which edges appear
 *    in the XML (directional facts).
 */

import { parse as parseHtml } from 'node-html-parser';
import type { DiagramType, ReverseConversionResult } from '../registry';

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

const SHAPE_KINDS: ReadonlySet<string> = new Set<ShapeKind>([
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

const REL_KINDS: ReadonlySet<string> = new Set<RelKind>([
  'Rel',
  'BiRel',
  'Rel_Back',
  'Rel_Up',
  'Rel_Down',
  'Rel_Left',
  'Rel_Right',
]);

function isShapeKind(s: string): s is ShapeKind {
  return SHAPE_KINDS.has(s);
}
function isRelKind(s: string): s is RelKind {
  return REL_KINDS.has(s);
}

function isBoundaryKind(k: ShapeKind): boolean {
  return k === 'System_Boundary' || k === 'Container_Boundary' || k === 'Deployment_Node';
}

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
  twC4Kind: string | null;
  twC4Tech: string | null;
  twC4Desc: string | null;
  twC4RelKind: string | null;
  twC4RelTech: string | null;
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

function readCells(xml: string): DrawioCell[] {
  const root = parseHtml(xml);
  const els = root.querySelectorAll('mxcell');
  return els.map((c) => ({
    id: c.getAttribute('id') ?? '',
    value: xmlUnescape(c.getAttribute('value') ?? ''),
    style: c.getAttribute('style') ?? '',
    vertex: c.getAttribute('vertex') === '1',
    edge: c.getAttribute('edge') === '1',
    source: c.getAttribute('source') ?? null,
    target: c.getAttribute('target') ?? null,
    parent: c.getAttribute('parent') ?? '',
    twId: c.getAttribute('data-tw-id') ?? null,
    twC4Kind: c.getAttribute('data-tw-c4-kind') ?? null,
    twC4Tech: c.getAttribute('data-tw-c4-tech') ?? null,
    twC4Desc: c.getAttribute('data-tw-c4-desc') ?? null,
    twC4RelKind: c.getAttribute('data-tw-c4-rel-kind') ?? null,
    twC4RelTech: c.getAttribute('data-tw-c4-rel-tech') ?? null,
  }));
}

/** Recover the variant first-line token from the XML comment marker, or
 * fall back to `type` when the comment is missing.
 *
 * `type` is the DiagramType the registry dispatched on — already one of
 * the five `C4*` tokens — so the fallback is always a valid C4 first
 * line. The comment scan is a forward-compat hedge in case drawio adds
 * canvas state we didn't author.
 */
function readVariant(xml: string, type: DiagramType): string {
  const m = /tw:c4-variant=(Context|Container|Component|Dynamic|Deployment)/.exec(xml);
  if (m) return `C4${m[1]}`;
  return type;
}

/** Style → shape kind fallback when `data-tw-c4-kind` is missing
 * (drawio user pasted a fresh shape). */
function classifyByStyle(style: string): ShapeKind {
  if (style.includes('mxgraph.c4.person')) return 'Person';
  if (style.includes('mxgraph.c4.softwareSystem')) return 'System';
  if (style.includes('mxgraph.c4.container')) return 'Container';
  if (style.includes('mxgraph.c4.component')) return 'Component';
  if (style.includes('swimlane')) return 'System_Boundary';
  return 'System';
}

function classifyCell(cell: DrawioCell): ShapeKind {
  if (cell.twC4Kind && isShapeKind(cell.twC4Kind)) return cell.twC4Kind;
  return classifyByStyle(cell.style);
}

function classifyRel(cell: DrawioCell): RelKind {
  if (cell.twC4RelKind && isRelKind(cell.twC4RelKind)) return cell.twC4RelKind;
  // Style hint: bidirectional arrow → BiRel.
  if (cell.style.includes('startArrow=classic') && cell.style.includes('endArrow=classic')) {
    return 'BiRel';
  }
  return 'Rel';
}

interface NodeInfo {
  cellId: string;
  parentCellId: string;
  kind: ShapeKind;
  mermaidId: string;
  label: string;
  tech: string;
  desc: string;
  childCellIds: string[];
}

interface EdgeInfo {
  cellId: string;
  parentCellId: string;
  sourceCellId: string;
  targetCellId: string;
  kind: RelKind;
  label: string;
  tech: string;
}

/** Quote a Mermaid C4 argument: macros expect quoted strings for
 * label/tech/desc fields. We unconditionally wrap user-supplied text in
 * double quotes (and escape any embedded `"`). The id (first positional
 * arg) is NOT quoted — C4 ids are bare identifiers. */
function quoteArg(s: string): string {
  return `"${s.replace(/"/g, '\\"')}"`;
}

/**
 * Recover the label / tech / desc text from a vertex cell. The
 * structured tuple is stored in `data-tw-c4-tech` / `data-tw-c4-desc`;
 * the cell `value` carries the label (and, for shapes that have tech,
 * a `[tech]` line + a desc line for human editing). When the data-tw-*
 * hints are present we trust them; otherwise we best-effort parse the
 * value text — first non-empty line is label, `[...]` line is tech,
 * remaining line is desc.
 */
function recoverFields(cell: DrawioCell): { label: string; tech: string; desc: string } {
  const tech = cell.twC4Tech ?? '';
  const desc = cell.twC4Desc ?? '';
  // Label: first line of value, or empty.
  const lines = cell.value
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  let label = '';
  if (lines.length > 0) {
    // Strip `[tech]` lines and treat the first non-bracketed, non-desc
    // line as the label.
    for (const l of lines) {
      if (l.startsWith('[') && l.endsWith(']')) continue;
      if (l === desc) continue;
      label = l;
      break;
    }
  }
  // Fallback when data-tw-tech wasn't set: salvage `[tech]` from the
  // value text.
  let techOut = tech;
  if (techOut.length === 0) {
    const techLine = lines.find((l) => l.startsWith('[') && l.endsWith(']'));
    if (techLine) techOut = techLine.slice(1, -1);
  }
  return { label, tech: techOut, desc };
}

export function drawioToMermaid(xml: string, type: DiagramType): ReverseConversionResult {
  const notes: string[] = [];
  const variantHeader = readVariant(xml, type);
  const cells = readCells(xml);

  // Build node map.
  const nodeByCellId = new Map<string, NodeInfo>();
  for (const c of cells) {
    if (!c.vertex) continue;
    if (c.id === '0' || c.id === '1') continue;
    const kind = classifyCell(c);
    const { label, tech, desc } = recoverFields(c);
    const mermaidId = c.twId ?? c.id;
    nodeByCellId.set(c.id, {
      cellId: c.id,
      parentCellId: c.parent,
      kind,
      mermaidId,
      label,
      tech,
      desc,
      childCellIds: [],
    });
  }
  // Wire up boundary children.
  for (const node of nodeByCellId.values()) {
    const parent = nodeByCellId.get(node.parentCellId);
    if (parent && isBoundaryKind(parent.kind)) {
      parent.childCellIds.push(node.cellId);
    }
  }

  // Edges (relations).
  const edges: EdgeInfo[] = [];
  for (const c of cells) {
    if (!c.edge) continue;
    if (c.source === null || c.target === null) {
      notes.push(`edge ${c.id} missing source/target — dropped`);
      continue;
    }
    edges.push({
      cellId: c.id,
      parentCellId: c.parent,
      sourceCellId: c.source,
      targetCellId: c.target,
      kind: classifyRel(c),
      label: c.value.trim(),
      tech: c.twC4RelTech ?? '',
    });
  }

  // Emit Mermaid. We render boundary scopes recursively; non-boundary
  // vertices at each scope are emitted first, then rels at that scope.
  function emitVertex(node: NodeInfo, indent: number, out: string[]): void {
    const pad = '  '.repeat(indent);
    const args: string[] = [node.mermaidId];
    args.push(quoteArg(node.label));
    if (
      node.kind === 'Container' ||
      node.kind === 'ContainerDb' ||
      node.kind === 'Component' ||
      node.kind === 'ComponentDb'
    ) {
      // Tech + desc.
      args.push(quoteArg(node.tech));
      args.push(quoteArg(node.desc));
      out.push(`${pad}${node.kind}(${args.join(', ')})`);
      return;
    }
    if (node.kind === 'Deployment_Node') {
      // Optional tech + desc when present.
      if (node.tech.length > 0) args.push(quoteArg(node.tech));
      if (node.desc.length > 0 && node.tech.length === 0) {
        // (id, label, desc) with no tech — preserve the desc as 3rd arg.
        args.push(quoteArg(node.desc));
      } else if (node.desc.length > 0) {
        args.push(quoteArg(node.desc));
      }
      // Will append `{` outside.
      out.push(`${pad}${node.kind}(${args.join(', ')}) {`);
      for (const ccid of node.childCellIds) {
        const child = nodeByCellId.get(ccid);
        if (child) emitVertex(child, indent + 1, out);
      }
      // Edges parented to this boundary.
      for (const e of edges) {
        if (e.parentCellId !== node.cellId) continue;
        emitEdge(e, indent + 1, out);
      }
      out.push(`${pad}}`);
      return;
    }
    if (node.kind === 'System_Boundary' || node.kind === 'Container_Boundary') {
      // (id, label) + block.
      out.push(`${pad}${node.kind}(${args.join(', ')}) {`);
      for (const ccid of node.childCellIds) {
        const child = nodeByCellId.get(ccid);
        if (child) emitVertex(child, indent + 1, out);
      }
      for (const e of edges) {
        if (e.parentCellId !== node.cellId) continue;
        emitEdge(e, indent + 1, out);
      }
      out.push(`${pad}}`);
      return;
    }
    // Person / Person_Ext / System / System_Ext / SystemDb — (id, label,
    // desc?).
    if (node.desc.length > 0) args.push(quoteArg(node.desc));
    out.push(`${pad}${node.kind}(${args.join(', ')})`);
  }

  function emitEdge(e: EdgeInfo, indent: number, out: string[]): void {
    const pad = '  '.repeat(indent);
    const src = nodeByCellId.get(e.sourceCellId);
    const tgt = nodeByCellId.get(e.targetCellId);
    if (!src || !tgt) {
      notes.push(`edge ${e.cellId} references missing endpoint — dropped`);
      return;
    }
    const args: string[] = [src.mermaidId, tgt.mermaidId, quoteArg(e.label)];
    if (e.tech.length > 0) args.push(quoteArg(e.tech));
    out.push(`${pad}${e.kind}(${args.join(', ')})`);
  }

  const lines: string[] = [variantHeader];

  // Top-level vertices (parented to '1').
  for (const node of nodeByCellId.values()) {
    if (node.parentCellId !== '1') continue;
    emitVertex(node, 0, lines);
  }
  // Top-level edges (parented to '1').
  for (const e of edges) {
    if (e.parentCellId !== '1') continue;
    emitEdge(e, 0, lines);
  }

  return { text: lines.join('\n'), notes };
}
