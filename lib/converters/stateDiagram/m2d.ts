/**
 * stateDiagram Mermaid → draw.io converter (design D5, §K3a stateDiagram-v2
 * row, §A5 stateDiagram-v2 row, §K3 v1→v2 auto-upgrade rule).
 *
 * Parsing strategy: hand-rolled. `@mermaid-js/parser` v0.3.x does NOT
 * expose `stateDiagram` in its typed `parse(...)` overloads, so we parse
 * the documented A5 construct set directly — same approach Phases 7
 * (flowchart), 10 (sequenceDiagram) and 11 (classDiagram) took.
 *
 * Both first-line tokens `stateDiagram` and `stateDiagram-v2` enter the
 * same code path; v1 input is auto-upgraded to v2 internally per §K3
 * (which records itself on the `notes[]` channel).
 *
 * Output shape (per §K3a stateDiagram-v2 row):
 *  - `[*]` initial pseudo-state → `style="shape=mxgraph.flowchart.start1;..."`.
 *    Each occurrence of `[*]` on the LEFT side of an arrow gets its own
 *    initial node; each occurrence on the RIGHT side gets its own final
 *    node. (Mermaid semantics: `[*]` is contextual — initial when source,
 *    final when target.)
 *  - `[*]` final → `style="shape=mxgraph.flowchart.end1;..."`.
 *  - Regular state `Foo` → `style="shape=umlState;..."` with `Foo` as
 *    the `value`.
 *  - Composite state `state Outer { ... }` → `style="swimlane;..."`
 *    container; nested states/transitions parent to it.
 *  - Choice `state X <<choice>>` → `shape=mxgraph.flowchart.decision;`.
 *  - Fork/join `state X <<fork>>` / `<<join>>` → narrow bar
 *    `shape=line;strokeWidth=8;`.
 *  - Transition `A --> B: label` → edge with `value=label`.
 *
 * Round-trip metadata via `data-tw-*`:
 *  - `data-tw-id`: original Mermaid state id (so d2m can re-emit it).
 *  - `data-tw-kind`: `state` | `initial` | `final` | `choice` | `fork`
 *    | `join` | `composite` — disambiguates pseudo-states from named
 *    states.
 *  - `data-tw-stereotype`: `choice` | `fork` | `join` — preserved
 *    verbatim for the `<<...>>` annotation.
 */

import type { ConversionResult } from '../registry';

// ─── parsed-IR types ────────────────────────────────────────────────────────

type StereoKind = 'choice' | 'fork' | 'join';
type NodeKind = 'state' | 'initial' | 'final' | 'choice' | 'fork' | 'join' | 'composite';

interface StateNode {
  /** Stable internal id, unique across the whole diagram. */
  internalId: string;
  /** Mermaid identifier as written, or `[*]` for pseudo-states. */
  mermaidId: string;
  kind: NodeKind;
  /** Display value (state name for `state`/`composite`; empty otherwise). */
  value: string;
  /** Parent composite-state internal id, or null for top-level. */
  parentInternalId: string | null;
  /** Children (only meaningful when kind === 'composite'). */
  children: StateNode[];
}

interface Transition {
  /** Internal id of the source node. */
  sourceInternalId: string;
  /** Internal id of the target node. */
  targetInternalId: string;
  /** Optional label text. */
  label: string;
  /** Parent composite-state internal id, or null for top-level. */
  parentInternalId: string | null;
}

interface Parsed {
  /** Top-level nodes, in source order. */
  topNodes: StateNode[];
  /** All transitions across the whole diagram, in source order. */
  transitions: Transition[];
  notes: string[];
}

// ─── parser ─────────────────────────────────────────────────────────────────

const STATE_ID_RE = /[A-Za-z_][A-Za-z0-9_]*/;

/** `state Foo <<choice>>` declaration (no opening brace). */
function parseStereotypeDecl(
  line: string,
): { id: string; stereo: StereoKind } | null {
  const m = new RegExp(
    `^state\\s+(${STATE_ID_RE.source})\\s+<<\\s*(choice|fork|join)\\s*>>\\s*$`,
  ).exec(line);
  if (!m) return null;
  return { id: m[1], stereo: m[2] as StereoKind };
}

/** `state Foo {` composite-block open (multi-line) or `state Foo` bare. */
function parseStateDecl(line: string): { id: string; isComposite: boolean } | null {
  const open = new RegExp(`^state\\s+(${STATE_ID_RE.source})\\s*\\{\\s*$`).exec(line);
  if (open) return { id: open[1], isComposite: true };
  const bare = new RegExp(`^state\\s+(${STATE_ID_RE.source})\\s*$`).exec(line);
  if (bare) return { id: bare[1], isComposite: false };
  return null;
}

/** Mermaid transition: `A --> B` or `A --> B: label`. `A`/`B` may be `[*]`. */
function parseTransition(
  line: string,
): { src: string; tgt: string; label: string } | null {
  const endpoint = `(?:${STATE_ID_RE.source}|\\[\\*\\])`;
  const m = new RegExp(`^(${endpoint})\\s*-->\\s*(${endpoint})\\s*(?::\\s*(.*))?$`).exec(line);
  if (!m) return null;
  return { src: m[1], tgt: m[2], label: (m[3] ?? '').trim() };
}

function isHeaderLine(line: string): boolean {
  return line === 'stateDiagram' || line === 'stateDiagram-v2';
}

function parseMermaid(text: string): Parsed {
  const notes: string[] = [];
  const lines = text.split(/\r?\n/).map((l) => l.trim());

  // Detect first-line token and record v1 auto-upgrade if applicable.
  let firstNonBlank: string | null = null;
  for (const l of lines) {
    if (l.length === 0 || l.startsWith('%%')) continue;
    firstNonBlank = l;
    break;
  }
  if (firstNonBlank === 'stateDiagram') {
    notes.push('v1 stateDiagram syntax upgraded to stateDiagram-v2 internally');
  }

  let nextInternal = 0;
  function newInternalId(): string {
    nextInternal += 1;
    return `n${nextInternal}`;
  }

  const topNodes: StateNode[] = [];
  const transitions: Transition[] = [];
  // Stereotype declarations encountered out-of-line (e.g. `state X <<choice>>`)
  // before X is seen as a transition endpoint. Map: mermaid id → stereo.
  const stereoFor = new Map<string, StereoKind>();
  // Map: scope key (parent internal id or '__root__') → mermaid id → node.
  // We keep one scope per composite so a name reused inside a different
  // composite gets its own node (Mermaid's actual scoping rule).
  const nodesByScope = new Map<string, Map<string, StateNode>>();
  function scopeKey(parentInternalId: string | null): string {
    return parentInternalId ?? '__root__';
  }
  function getOrCreateScope(parentInternalId: string | null): Map<string, StateNode> {
    const key = scopeKey(parentInternalId);
    const existing = nodesByScope.get(key);
    if (existing) return existing;
    const m = new Map<string, StateNode>();
    nodesByScope.set(key, m);
    return m;
  }

  function ensureNode(
    mermaidId: string,
    parentInternalId: string | null,
    parentChildren: StateNode[] | null,
  ): StateNode {
    const scope = getOrCreateScope(parentInternalId);
    // Pseudo-states never coalesce — every `[*]` becomes its own node so
    // direction-specific semantics survive the round-trip.
    if (mermaidId === '[*]') {
      // Sentinel: parser passes the context (initial/final) separately.
      throw new Error('ensureNode must not be called with [*]');
    }
    const existing = scope.get(mermaidId);
    if (existing) return existing;
    const stereo = stereoFor.get(mermaidId);
    const node: StateNode = {
      internalId: newInternalId(),
      mermaidId,
      kind:
        stereo === 'choice'
          ? 'choice'
          : stereo === 'fork'
            ? 'fork'
            : stereo === 'join'
              ? 'join'
              : 'state',
      value: stereo ? '' : mermaidId,
      parentInternalId,
      children: [],
    };
    scope.set(mermaidId, node);
    if (parentChildren !== null) {
      parentChildren.push(node);
    } else {
      topNodes.push(node);
    }
    return node;
  }

  function newPseudoNode(
    kind: 'initial' | 'final',
    parentInternalId: string | null,
    parentChildren: StateNode[] | null,
  ): StateNode {
    const node: StateNode = {
      internalId: newInternalId(),
      mermaidId: '[*]',
      kind,
      value: '',
      parentInternalId,
      children: [],
    };
    if (parentChildren !== null) {
      parentChildren.push(node);
    } else {
      topNodes.push(node);
    }
    return node;
  }

  /**
   * Process a range of lines belonging to a single scope (top-level or
   * inside a composite state's `{ ... }`). Returns the index of the
   * line AFTER the scope's closing brace (or end-of-input for the top
   * scope). `parentInternalId` is the composite-state internal id, or
   * null for the top scope.
   */
  function processScope(
    startIdx: number,
    parentInternalId: string | null,
    parentChildren: StateNode[] | null,
  ): number {
    let i = startIdx;
    while (i < lines.length) {
      const raw = lines[i];
      i++;
      if (raw.length === 0) continue;
      if (raw.startsWith('%%')) continue;
      if (raw === '}') return i;
      if (isHeaderLine(raw)) continue;

      // `state Foo <<choice>>` — record stereotype, no node yet (the node
      // is created when Foo first appears as a transition endpoint).
      const stereo = parseStereotypeDecl(raw);
      if (stereo) {
        stereoFor.set(stereo.id, stereo.stereo);
        // Eagerly materialize the node so it shows up even if it
        // never appears as an endpoint (rare but valid).
        ensureNode(stereo.id, parentInternalId, parentChildren);
        continue;
      }

      // `state Foo {` — open composite block. Recurse.
      const decl = parseStateDecl(raw);
      if (decl) {
        if (decl.isComposite) {
          // If a plain state with this name was already materialized
          // (e.g. it appeared in an earlier transition), upgrade it to
          // composite in-place rather than creating a duplicate.
          const scope = getOrCreateScope(parentInternalId);
          let node = scope.get(decl.id) ?? null;
          if (node && node.kind === 'state') {
            node.kind = 'composite';
            node.value = decl.id;
          } else if (!node) {
            node = {
              internalId: newInternalId(),
              mermaidId: decl.id,
              kind: 'composite',
              value: decl.id,
              parentInternalId,
              children: [],
            };
            // Composite name lives in the parent scope so transitions
            // in the parent can target it by name.
            scope.set(decl.id, node);
            if (parentChildren !== null) {
              parentChildren.push(node);
            } else {
              topNodes.push(node);
            }
          }
          i = processScope(i, node.internalId, node.children);
        } else {
          // `state Foo` bare declaration — just materialize.
          ensureNode(decl.id, parentInternalId, parentChildren);
        }
        continue;
      }

      // Transition.
      const tr = parseTransition(raw);
      if (tr) {
        let srcNode: StateNode;
        let tgtNode: StateNode;
        if (tr.src === '[*]') {
          srcNode = newPseudoNode('initial', parentInternalId, parentChildren);
        } else {
          srcNode = ensureNode(tr.src, parentInternalId, parentChildren);
        }
        if (tr.tgt === '[*]') {
          tgtNode = newPseudoNode('final', parentInternalId, parentChildren);
        } else {
          tgtNode = ensureNode(tr.tgt, parentInternalId, parentChildren);
        }
        transitions.push({
          sourceInternalId: srcNode.internalId,
          targetInternalId: tgtNode.internalId,
          label: tr.label,
          parentInternalId,
        });
        continue;
      }

      notes.push(`unrecognised line: ${raw}`);
    }
    return i;
  }

  processScope(0, null, null);

  return { topNodes, transitions, notes };
}

// ─── XML emission ───────────────────────────────────────────────────────────

const STATE_STYLE = 'shape=umlState;whiteSpace=wrap;html=1;';
const INITIAL_STYLE = 'shape=mxgraph.flowchart.start1;fillColor=#000000;html=1;';
const FINAL_STYLE = 'shape=mxgraph.flowchart.end1;fillColor=#000000;html=1;';
const CHOICE_STYLE = 'shape=mxgraph.flowchart.decision;whiteSpace=wrap;html=1;';
const FORK_JOIN_STYLE = 'shape=line;strokeWidth=8;html=1;';
const COMPOSITE_STYLE = 'swimlane;whiteSpace=wrap;html=1;startSize=24;';
const EDGE_STYLE = 'endArrow=classic;html=1;';

function styleFor(node: StateNode): string {
  switch (node.kind) {
    case 'state':
      return STATE_STYLE;
    case 'initial':
      return INITIAL_STYLE;
    case 'final':
      return FINAL_STYLE;
    case 'choice':
      return CHOICE_STYLE;
    case 'fork':
    case 'join':
      return FORK_JOIN_STYLE;
    case 'composite':
      return COMPOSITE_STYLE;
  }
}

function stereotypeFor(node: StateNode): StereoKind | null {
  if (node.kind === 'choice' || node.kind === 'fork' || node.kind === 'join') return node.kind;
  return null;
}

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/\n/g, '&#10;');
}

interface LayoutGeom {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Deterministic grid layout. Top-level nodes flow left-to-right at
 * y=40; composite-state children flow left-to-right inside the
 * swimlane starting at relative (10, 40). A5/A6 do not assert
 * positions, so the values just need to be stable.
 */
function layoutNodes(topNodes: StateNode[]): Map<string, LayoutGeom> {
  const out = new Map<string, LayoutGeom>();
  const PAD_X = 40;
  const PAD_Y = 40;
  const STATE_W = 120;
  const STATE_H = 60;
  const PSEUDO_W = 30;
  const PSEUDO_H = 30;
  const CHOICE_W = 60;
  const CHOICE_H = 60;
  const BAR_W = 100;
  const BAR_H = 10;
  const COMPOSITE_W_MIN = 240;
  const COMPOSITE_H_MIN = 160;
  const GAP_X = 40;

  function sizeOf(node: StateNode): { w: number; h: number } {
    switch (node.kind) {
      case 'state':
        return { w: STATE_W, h: STATE_H };
      case 'initial':
      case 'final':
        return { w: PSEUDO_W, h: PSEUDO_H };
      case 'choice':
        return { w: CHOICE_W, h: CHOICE_H };
      case 'fork':
      case 'join':
        return { w: BAR_W, h: BAR_H };
      case 'composite':
        // Composite size based on its children laid out inline.
        return computeCompositeSize(node);
    }
  }

  function computeCompositeSize(node: StateNode): { w: number; h: number } {
    let cursorX = 10;
    let maxH = 0;
    for (const child of node.children) {
      const s = sizeOf(child);
      cursorX += s.w + GAP_X;
      if (s.h > maxH) maxH = s.h;
    }
    const w = Math.max(COMPOSITE_W_MIN, cursorX);
    const h = Math.max(COMPOSITE_H_MIN, maxH + 80);
    return { w, h };
  }

  function layoutScope(nodes: StateNode[], startX: number, startY: number): void {
    let cursorX = startX;
    for (const node of nodes) {
      const s = sizeOf(node);
      out.set(node.internalId, { x: cursorX, y: startY, w: s.w, h: s.h });
      if (node.kind === 'composite') {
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

  // Walk all nodes (depth-first) so composite children are emitted with
  // the correct `parent` reference.
  function emitNode(node: StateNode): void {
    const parentRef = node.parentInternalId === null ? '1' : node.parentInternalId;
    const geom = geomById.get(node.internalId);
    if (geom === undefined) return;
    const value = xmlEscape(node.value);
    const style = styleFor(node);
    const stereo = stereotypeFor(node);
    const stereoAttr = stereo !== null ? ` data-tw-stereotype="${stereo}"` : '';
    // Pseudo-states use `[*]` as their tw-id, which is meaningful enough
    // for d2m to recover the contextual emission.
    const twId = node.mermaidId;
    const twIdAttr = ` data-tw-id="${xmlEscape(twId)}"`;
    const twKindAttr = ` data-tw-kind="${node.kind}"`;
    cells.push(
      `<mxCell id="${node.internalId}" value="${value}" style="${style}" vertex="1" parent="${parentRef}"${twIdAttr}${twKindAttr}${stereoAttr}>` +
        `<mxGeometry x="${geom.x}" y="${geom.y}" width="${geom.w}" height="${geom.h}" as="geometry"/>` +
        `</mxCell>`,
    );
    for (const child of node.children) emitNode(child);
  }

  for (const node of parsed.topNodes) emitNode(node);

  // Edges: parented to their containing scope so drawio scopes them
  // correctly inside swimlanes.
  let nextEdgeId = 10000;
  for (const tr of parsed.transitions) {
    const edgeId = `e${nextEdgeId++}`;
    const parentRef = tr.parentInternalId === null ? '1' : tr.parentInternalId;
    const labelAttr = tr.label.length > 0 ? `value="${xmlEscape(tr.label)}"` : 'value=""';
    cells.push(
      `<mxCell id="${edgeId}" ${labelAttr} style="${EDGE_STYLE}" edge="1" parent="${parentRef}" source="${tr.sourceInternalId}" target="${tr.targetInternalId}">` +
        `<mxGeometry relative="1" as="geometry"/>` +
        `</mxCell>`,
    );
  }

  const xml =
    `<mxfile host="thousand-words">` +
    `<diagram id="stateDiagram" name="StateDiagram">` +
    `<!-- tw:diagram-type=stateDiagram-v2 -->` +
    `<mxGraphModel dx="800" dy="600" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1">` +
    `<root>` +
    cells.join('') +
    `</root>` +
    `</mxGraphModel>` +
    `</diagram>` +
    `</mxfile>`;

  return { xml, notes: parsed.notes };
}
