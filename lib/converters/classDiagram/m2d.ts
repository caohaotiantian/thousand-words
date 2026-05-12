/**
 * classDiagram Mermaid → draw.io converter (design D5, §K3a classDiagram
 * row, §A5 classDiagram row).
 *
 * Parsing strategy: hand-rolled. `@mermaid-js/parser` v0.3.x does NOT
 * expose `classDiagram` in its typed `parse(...)` overloads (the
 * package exposes only `info | packet | pie | architecture | gitGraph`),
 * so we parse the documented A5 construct set directly — same approach
 * Phases 7 (flowchart) and 10 (sequenceDiagram) took.
 *
 * Output shape (per §K3a classDiagram row):
 *  - `class X` declarations → `<mxCell vertex="1" style="shape=umlClass;...">`.
 *    The cell `value` encodes the UML compartments separated by literal
 *    newlines (XML-escaped as `&#10;`):
 *        line 1  = `<<stereotype>>` if present
 *        line 2  = class header (with `~T~` generic verbatim)
 *        lines+  = member lines, each carrying its visibility prefix
 *    Generics use the literal `~T~` notation Mermaid expects on input.
 *  - Relations → edges. Mermaid arrow → drawio edge style:
 *        `<|--`  (inheritance) → `endArrow=block;html=1;`
 *        `*--`   (composition) → `endArrow=diamondThin;endFill=1;html=1;`
 *        `o--`   (aggregation) → `endArrow=diamondThin;endFill=0;html=1;`
 *        `-->`   (association) → `endArrow=open;html=1;`
 *    The Mermaid surface form `A <|-- B` reads "B inherits from A", so
 *    the edge in draw.io points from B → A with the block arrowhead at
 *    A. The same source-target convention is applied to composition
 *    and aggregation (the diamond decorates the *whole* end).
 *    Association `-->` is directional in the source-form direction.
 *  - Interface stereotype `<<interface>>` recorded both inside the
 *    cell value (so it renders) AND on a `data-tw-stereotype="interface"`
 *    attribute so d2m can re-emit it cleanly.
 *
 * Layout (deterministic grid; A5 / A6 do NOT assert positions):
 *  - Classes: 220px apart on the X-axis, default width 160, height
 *    grows with member count (28px per row + 32px header).
 */

import type { ConversionResult } from '../registry';

type RelationKind = 'inheritance' | 'composition' | 'aggregation' | 'association';

interface ClassDecl {
  /** Mermaid identifier including any `~T~` generic. */
  id: string;
  /** Optional `<<stereotype>>` (without the brackets). */
  stereotype: string | null;
  /** Member lines, each with its visibility prefix verbatim. */
  members: string[];
}

interface Relation {
  /** Mermaid LHS identifier. */
  left: string;
  /** Mermaid RHS identifier. */
  right: string;
  kind: RelationKind;
}

interface Parsed {
  classes: ClassDecl[];
  relations: Relation[];
  notes: string[];
}

// ─── parser ─────────────────────────────────────────────────────────────────

const HEADER_RE = /^classDiagram\s*$/;

/** A Mermaid class identifier: optionally followed by `~T~` for generics. */
const CLASS_ID_RE = /[A-Za-z_][A-Za-z0-9_]*(?:~[^~]+~)?/;

/**
 * Match `class Name { ... }` (single-line) or `class Name {` (multi-line
 * open). Returns the parsed parts; the multi-line variant signals open.
 */
function parseClassOpen(
  line: string,
): { id: string; inlineBody: string | null; isOpen: boolean } | null {
  // `class Name { body }` single-line — body may be empty.
  const single = new RegExp(`^class\\s+(${CLASS_ID_RE.source})\\s*\\{\\s*(.*)\\s*\\}\\s*$`).exec(
    line,
  );
  if (single) return { id: single[1], inlineBody: single[2], isOpen: false };
  // `class Name {`
  const open = new RegExp(`^class\\s+(${CLASS_ID_RE.source})\\s*\\{\\s*$`).exec(line);
  if (open) return { id: open[1], inlineBody: null, isOpen: true };
  // `class Name` bare.
  const bare = new RegExp(`^class\\s+(${CLASS_ID_RE.source})\\s*$`).exec(line);
  if (bare) return { id: bare[1], inlineBody: '', isOpen: false };
  return null;
}

/**
 * Match a relation line. Supports the four kinds documented in K3a:
 *   `A <|-- B`  inheritance
 *   `A *-- B`   composition
 *   `A o-- B`   aggregation
 *   `A --> B`   association
 * Trailing label after `:` (e.g. `A --> B : uses`) is currently dropped
 * to `notes[]` — round-trip preserves the relation but not the label.
 */
function parseRelation(line: string): { rel: Relation; droppedLabel: string | null } | null {
  const re = new RegExp(
    `^(${CLASS_ID_RE.source})\\s*(<\\|--|\\*--|o--|-->)\\s*(${CLASS_ID_RE.source})\\s*(?::\\s*(.*))?$`,
  );
  const m = re.exec(line);
  if (!m) return null;
  const [, left, arrow, right, label] = m;
  let kind: RelationKind;
  switch (arrow) {
    case '<|--':
      kind = 'inheritance';
      break;
    case '*--':
      kind = 'composition';
      break;
    case 'o--':
      kind = 'aggregation';
      break;
    case '-->':
      kind = 'association';
      break;
    default:
      return null;
  }
  const droppedLabel = label !== undefined && label.trim().length > 0 ? label.trim() : null;
  return { rel: { left, right, kind }, droppedLabel };
}

/**
 * Split a single-line class body (`{ +x; +y(); <<interface>> }` content)
 * into member tokens. Separators are `;` and the line itself was on a
 * single line so we treat semicolons as the primary delimiter; a
 * stereotype `<<...>>` is extracted out of the member list.
 */
function splitInlineBody(body: string): { stereotype: string | null; members: string[] } {
  const parts = body
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  let stereotype: string | null = null;
  const members: string[] = [];
  for (const p of parts) {
    const st = /^<<\s*([^<>]+?)\s*>>$/.exec(p);
    if (st) {
      stereotype = st[1].trim();
      continue;
    }
    members.push(p);
  }
  return { stereotype, members };
}

function parseMermaid(text: string): Parsed {
  const out: Parsed = { classes: [], relations: [], notes: [] };
  const byId = new Map<string, ClassDecl>();

  function ensureClass(id: string): ClassDecl {
    const existing = byId.get(id);
    if (existing) return existing;
    const decl: ClassDecl = { id, stereotype: null, members: [] };
    byId.set(id, decl);
    out.classes.push(decl);
    return decl;
  }

  const lines = text.split(/\r?\n/);
  let i = 0;
  while (i < lines.length) {
    const raw = lines[i];
    const line = raw.trim();
    i++;
    if (line.length === 0) continue;
    if (line.startsWith('%%')) continue;
    if (HEADER_RE.test(line)) continue;

    // Class open (single- or multi-line).
    const co = parseClassOpen(line);
    if (co) {
      const decl = ensureClass(co.id);
      if (co.isOpen) {
        // Multi-line block: consume member lines until matching `}`.
        while (i < lines.length) {
          const inner = lines[i].trim();
          i++;
          if (inner === '}') break;
          if (inner.length === 0) continue;
          if (inner.startsWith('%%')) continue;
          const st = /^<<\s*([^<>]+?)\s*>>$/.exec(inner);
          if (st) {
            decl.stereotype = st[1].trim();
            continue;
          }
          decl.members.push(inner);
        }
      } else if (co.inlineBody !== null) {
        const { stereotype, members } = splitInlineBody(co.inlineBody);
        if (stereotype !== null) decl.stereotype = stereotype;
        for (const m of members) decl.members.push(m);
      }
      continue;
    }

    // Relation.
    const rel = parseRelation(line);
    if (rel) {
      ensureClass(rel.rel.left);
      ensureClass(rel.rel.right);
      out.relations.push(rel.rel);
      if (rel.droppedLabel !== null) {
        out.notes.push(`relation label dropped: ${line}`);
      }
      continue;
    }

    out.notes.push(`unrecognised line: ${line}`);
  }

  return out;
}

// ─── XML emission ───────────────────────────────────────────────────────────

const CLASS_STYLE_BASE = 'shape=umlClass;whiteSpace=wrap;html=1;';

const EDGE_STYLE_FOR_RELATION: Record<RelationKind, string> = {
  inheritance: 'endArrow=block;html=1;',
  composition: 'endArrow=diamondThin;endFill=1;html=1;',
  aggregation: 'endArrow=diamondThin;endFill=0;html=1;',
  association: 'endArrow=open;html=1;',
};

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    // Encode literal newlines so the attribute survives single-line XML.
    .replace(/\n/g, '&#10;');
}

/**
 * Build the value text for a class cell. Format:
 *   <<stereotype>>\n  (if any)
 *   ClassName\n
 *   member1\n
 *   member2...
 */
function classValueText(decl: ClassDecl): string {
  const lines: string[] = [];
  if (decl.stereotype !== null) lines.push(`<<${decl.stereotype}>>`);
  lines.push(decl.id);
  for (const m of decl.members) lines.push(m);
  return lines.join('\n');
}

/**
 * Map Mermaid relation operand order to draw.io edge source/target.
 * The drawio convention is that the *decorated* end of the edge is the
 * `target` (endArrow). Mermaid syntax for inheritance `A <|-- B` reads
 * "B inherits from A" with the block arrow at A; therefore the
 * direction is B → A. Same convention for composition / aggregation
 * (the diamond is at the *whole* class, which is the LHS in the
 * Mermaid syntax). Association `-->` is directional in the source-form
 * direction (LHS → RHS).
 */
function edgeSourceTarget(rel: Relation): { sourceId: string; targetId: string } {
  if (rel.kind === 'association') {
    return { sourceId: rel.left, targetId: rel.right };
  }
  return { sourceId: rel.right, targetId: rel.left };
}

export function mermaidToDrawio(text: string): ConversionResult {
  const parsed = parseMermaid(text);

  let nextCellId = 2;
  const classCellId = new Map<string, string>();
  for (const decl of parsed.classes) {
    classCellId.set(decl.id, String(nextCellId++));
  }

  // Geometry constants.
  const CLASS_W = 160;
  const HEADER_H = 32;
  const MEMBER_H = 28;
  const CLASS_GAP_X = 220;
  const CLASS_LEFT_PAD = 40;
  const CLASS_TOP_PAD = 40;

  const cells: string[] = [];
  cells.push('<mxCell id="0" />');
  cells.push('<mxCell id="1" parent="0" />');

  parsed.classes.forEach((decl, idx) => {
    const id = classCellId.get(decl.id);
    if (id === undefined) return;
    const x = CLASS_LEFT_PAD + idx * CLASS_GAP_X;
    const y = CLASS_TOP_PAD;
    const stereotypeRows = decl.stereotype !== null ? 1 : 0;
    const rows = stereotypeRows + 1 + decl.members.length;
    const h = HEADER_H + (rows - 1) * MEMBER_H;
    const valueAttr = xmlEscape(classValueText(decl));
    const idAttr = ` data-tw-id="${xmlEscape(decl.id)}"`;
    const stereoAttr =
      decl.stereotype !== null
        ? ` data-tw-stereotype="${xmlEscape(decl.stereotype)}"`
        : '';
    cells.push(
      `<mxCell id="${id}" value="${valueAttr}" style="${CLASS_STYLE_BASE}" vertex="1" parent="1"${idAttr}${stereoAttr}>` +
        `<mxGeometry x="${x}" y="${y}" width="${CLASS_W}" height="${h}" as="geometry"/>` +
        `</mxCell>`,
    );
  });

  parsed.relations.forEach((rel) => {
    const { sourceId: leftKey, targetId: rightKey } = edgeSourceTarget(rel);
    const srcCellId = classCellId.get(leftKey);
    const tgtCellId = classCellId.get(rightKey);
    if (srcCellId === undefined || tgtCellId === undefined) return;
    const edgeId = String(nextCellId++);
    const style = EDGE_STYLE_FOR_RELATION[rel.kind];
    cells.push(
      `<mxCell id="${edgeId}" value="" style="${style}" edge="1" parent="1" source="${srcCellId}" target="${tgtCellId}" data-tw-rel="${rel.kind}">` +
        `<mxGeometry relative="1" as="geometry"/>` +
        `</mxCell>`,
    );
  });

  const xml =
    `<mxfile host="thousand-words">` +
    `<diagram id="classDiagram" name="ClassDiagram">` +
    `<!-- tw:diagram-type=classDiagram -->` +
    `<mxGraphModel dx="800" dy="600" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1">` +
    `<root>` +
    cells.join('') +
    `</root>` +
    `</mxGraphModel>` +
    `</diagram>` +
    `</mxfile>`;

  return { xml, notes: parsed.notes };
}
