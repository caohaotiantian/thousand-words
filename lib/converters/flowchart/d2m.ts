/**
 * Flowchart draw.io → Mermaid converter (design D7, §K3a flowchart row).
 *
 * Parses an `<mxfile>` produced by Phase 7's `mermaidToDrawio` (or by
 * the draw.io editor after user edits) and emits Mermaid flowchart text.
 *
 * Parsing strategy: `node-html-parser` for the structural walk. The
 * parser normalises tag names to lowercase, so selectors target
 * `mxcell`, `mxgeometry`, etc.
 *
 * Direction is recovered from the `<!-- tw:flowchart-direction=XX -->`
 * comment that `m2d` writes; if absent, defaults to `TD`.
 *
 * classDef tables are recovered from the matching
 * `<!-- tw:classDef NAME CSS -->` comments. The `data-tw-class` attribute
 * on each `<mxCell>` carries the preset name for that node, letting us
 * re-emit `class <id> <name>` lines.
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
  className: string | null;
}

type Shape =
  | 'rect'
  | 'round'
  | 'diamond'
  | 'circle'
  | 'parallelogram'
  | 'asymmetric'
  | 'hexagon'
  | 'cylinder';
type EdgeStyle = 'solid' | 'dashed' | 'thick' | 'noarrow';

function classifyShape(style: string): Shape {
  // Order matters: longer / more-specific markers first. `circle` shares
  // `ellipse` with `round` but is distinguished by `perimeter=ellipsePerimeter`.
  if (style.includes('shape=cylinder')) return 'cylinder';
  if (style.includes('shape=hexagon')) return 'hexagon';
  if (style.includes('shape=trapezoid')) return 'asymmetric';
  if (style.includes('perimeter=ellipsePerimeter')) return 'circle';
  if (style.includes('shape=parallelogram')) return 'parallelogram';
  if (style.includes('rhombus')) return 'diamond';
  if (style.includes('ellipse')) return 'round';
  return 'rect';
}

function classifyEdgeStyle(style: string): EdgeStyle {
  if (style.includes('endArrow=none')) return 'noarrow';
  if (style.includes('strokeWidth=2')) return 'thick';
  if (style.includes('dashed=1')) return 'dashed';
  return 'solid';
}

function isSwimlane(style: string): boolean {
  return style.includes('swimlane');
}

function shapeToMermaid(id: string, label: string, shape: Shape): string {
  switch (shape) {
    case 'rect':
      // Bare id when label equals id, else `id[label]`.
      return label === id ? id : `${id}[${label}]`;
    case 'round':
      return `${id}(${label})`;
    case 'diamond':
      return `${id}{${label}}`;
    case 'circle':
      return `${id}((${label}))`;
    case 'parallelogram':
      return `${id}[/${label}/]`;
    case 'asymmetric':
      return `${id}>${label}]`;
    case 'hexagon':
      return `${id}{{${label}}}`;
    case 'cylinder':
      return `${id}[(${label})]`;
  }
}

/**
 * Emit the Mermaid arrow token for an (edgeStyle, label) pair.
 *
 * Label-emission rule: when a label is present we use the
 * `arrow|label|` pipe-after syntax because it's the only form that
 * round-trips uniformly across all four edge styles (solid/dashed/
 * thick/noarrow). The text-in-arrow forms (`-- label -->` and
 * `== label ==>`) only exist for solid+thick.
 *
 * Note: dashed-with-label (`-. label .->`) IS a Mermaid syntax form,
 * but we standardise on `-.->|label|` because canonicalize() treats
 * both as equivalent after pipe-label parsing and the latter keeps
 * d2m emission uniform.
 */
function edgeArrow(style: EdgeStyle, label: string): string {
  const base = (() => {
    switch (style) {
      case 'solid':
        return '-->';
      case 'dashed':
        return '-.->';
      case 'thick':
        return '==>';
      case 'noarrow':
        return '---';
    }
  })();
  if (label.length === 0) return base;
  return `${base}|${label}|`;
}

function extractDirection(xml: string): string {
  const m = /tw:flowchart-direction=([A-Z]{2})/.exec(xml);
  return m ? m[1] : 'TD';
}

interface ClassDefRecord {
  name: string;
  cssText: string;
}

/**
 * Extract classDef declarations from `<!-- tw:classDef NAME CSS -->`
 * comments emitted by m2d. The comments live inside the `<diagram>`
 * wrapper before `<mxGraphModel>`.
 */
function extractClassDefs(xml: string): ClassDefRecord[] {
  const out: ClassDefRecord[] = [];
  const re = /<!--\s*tw:classDef\s+([A-Za-z_][A-Za-z0-9_]*)\s+([^]*?)\s*-->/g;
  for (const m of xml.matchAll(re)) {
    out.push({ name: m[1], cssText: m[2].trim() });
  }
  return out;
}

/** Decode XML entities back to plain text. We preserve `<br/>` literally
 * because Mermaid's multi-line node-text syntax uses the literal
 * `<br/>` token inside the bracketed label. */
function xmlUnescape(s: string): string {
  return s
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
    className: c.getAttribute('data-tw-class') ?? null,
  }));
}

export function drawioToMermaid(xml: string, type: DiagramType): ReverseConversionResult {
  // `type` is accepted to satisfy the `Converter` interface; flowchart
  // doesn't need to branch on it because this folder only handles
  // `flowchart` and `graph`, which emit identical Mermaid text.
  void type;

  const notes: string[] = [];
  const direction = extractDirection(xml);
  const classDefs = extractClassDefs(xml);
  const cells = readCells(xml);

  // Partition.
  const swimlanes = cells.filter((c) => c.vertex && isSwimlane(c.style));
  const nodes = cells.filter((c) => c.vertex && !isSwimlane(c.style));
  const edges = cells.filter((c) => c.edge);

  // Assign stable Mermaid ids. For drawio cells we round-trip back to
  // human-readable ids by allocating A, B, C, ... in cell-id numeric
  // order (which matches m2d emission order). This is just a
  // presentation choice; `canonicalize` will remap to its own canonical
  // ids anyway.
  function alphaId(n: number): string {
    let s = '';
    let k = n;
    do {
      s = String.fromCharCode(65 + (k % 26)) + s;
      k = Math.floor(k / 26) - 1;
    } while (k >= 0);
    return s;
  }

  // Build a deterministic order: nodes sorted by their drawio cell id
  // (numeric where possible) — m2d emits ids starting at 2, so this
  // mirrors declaration order.
  const ordered = [...nodes].sort((a, b) => {
    const an = Number(a.id);
    const bn = Number(b.id);
    if (Number.isFinite(an) && Number.isFinite(bn)) return an - bn;
    return a.id.localeCompare(b.id);
  });
  const mermaidIdFor = new Map<string, string>();
  ordered.forEach((n, i) => {
    mermaidIdFor.set(n.id, alphaId(i));
  });

  // Swimlane Mermaid ids (subgraph names). Use `S1`, `S2`, ... — these
  // are distinct from node ids so they don't collide in canonical form.
  const swimlaneNameFor = new Map<string, string>();
  swimlanes.forEach((s, i) => {
    swimlaneNameFor.set(s.id, s.value && /^[A-Za-z_][A-Za-z0-9_]*$/.test(s.value) ? s.value : `S${i + 1}`);
  });

  // Emit Mermaid.
  const lines: string[] = [`flowchart ${direction}`];

  // Emit classDef lines first so they appear at the top — canonicalize()
  // sorts contiguous classDef runs alphabetically anyway, so position
  // is canonical-equivalent regardless.
  for (const cd of classDefs) {
    lines.push(`classDef ${cd.name} ${cd.cssText}`);
  }

  // Group nodes by their drawio parent cell id.
  const nodesByParent = new Map<string, DrawioCell[]>();
  for (const n of ordered) {
    const arr = nodesByParent.get(n.parent) ?? [];
    arr.push(n);
    nodesByParent.set(n.parent, arr);
  }

  // Track which nodes have already been emitted as a standalone shape
  // line, so we can fold them into edge lines without duplicating shape
  // info.
  const emittedShape = new Set<string>();

  function emitNodeShape(n: DrawioCell): string {
    const id = mermaidIdFor.get(n.id) ?? n.id;
    const shape = classifyShape(n.style);
    const label = n.value === '' ? id : n.value;
    return shapeToMermaid(id, label, shape);
  }

  // Emit subgraph blocks first.
  for (const sw of swimlanes) {
    const swName = swimlaneNameFor.get(sw.id) ?? sw.id;
    lines.push(`subgraph ${swName}`);
    const members = nodesByParent.get(sw.id) ?? [];
    for (const m of members) {
      lines.push(emitNodeShape(m));
      emittedShape.add(m.id);
    }
    lines.push('end');
  }

  // Standalone (top-level) nodes that carry shape info but are not yet
  // emitted via a subgraph and won't be re-decorated when they appear in
  // an edge. Edges only emit shapes if the node hasn't been emitted yet
  // — for top-level rectangles with label === id this is fine to skip.
  // For non-default shapes we need a standalone line so the shape isn't
  // lost.
  for (const n of ordered) {
    if (emittedShape.has(n.id)) continue;
    if (n.parent !== '1' && !swimlanes.find((s) => s.id === n.parent)) continue;
    if (n.parent !== '1') continue; // top-level only
    const shape = classifyShape(n.style);
    const isDefault = shape === 'rect' && n.value === (mermaidIdFor.get(n.id) ?? '');
    if (!isDefault) {
      lines.push(emitNodeShape(n));
      emittedShape.add(n.id);
    }
  }

  // Edges.
  for (const e of edges) {
    if (e.source === null || e.target === null) {
      notes.push(`edge ${e.id} missing source/target — dropped`);
      continue;
    }
    const srcId = mermaidIdFor.get(e.source) ?? e.source;
    const tgtId = mermaidIdFor.get(e.target) ?? e.target;
    if (!mermaidIdFor.has(e.source) || !mermaidIdFor.has(e.target)) {
      notes.push(`edge ${e.id} references missing node — emitted with raw id`);
    }
    const arrow = edgeArrow(classifyEdgeStyle(e.style), e.value);
    lines.push(`${srcId} ${arrow} ${tgtId}`);
  }

  // Class assignments. Emit `class <id> <className>` for every node
  // that carries a `data-tw-class` attribute. We collect these after
  // the structural lines so the resulting Mermaid is readable; the
  // canonicalize() pass doesn't sort `class` lines explicitly, but
  // the order is deterministic by `ordered` and the identifier remap
  // is stable.
  for (const n of ordered) {
    if (!n.className) continue;
    const id = mermaidIdFor.get(n.id) ?? n.id;
    lines.push(`class ${id} ${n.className}`);
  }

  return { text: lines.join('\n'), notes };
}
