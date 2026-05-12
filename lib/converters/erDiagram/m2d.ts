/**
 * erDiagram Mermaid → draw.io converter (design D5, §K3a erDiagram row,
 * §A5 erDiagram row).
 *
 * Parsing strategy: hand-rolled. `@mermaid-js/parser` v0.3.x does NOT
 * expose `erDiagram` in its typed `parse(...)` overloads, so we parse
 * the documented A5 construct set directly — same approach Phases 7
 * (flowchart), 10 (sequenceDiagram), 11 (classDiagram), 12
 * (stateDiagram) took.
 *
 * Output shape (per §K3a erDiagram row):
 *  - Each entity `E { ... }` (or bare `E` appearing in a relationship)
 *    → `<mxCell vertex="1" style="shape=mxgraph.er.rounded_rect;...">`
 *    from the `er` library. The cell `value` is the entity name on the
 *    first line, followed by attribute lines (one per line, format
 *    `<type> <name> [<key>]`), separated by `&#10;` (XML-escaped
 *    newlines, same convention as classDiagram).
 *  - Each relationship `A <left-card>--<right-card> B : label` →
 *    `<mxCell edge="1">` connecting A → B. The relationship label
 *    becomes the edge `value`. Cardinality endpoints are encoded as
 *    `startLabel` and `endLabel` style hints, plus `data-tw-cardinality-left`
 *    / `data-tw-cardinality-right` attributes for unambiguous
 *    round-tripping. Non-identifying (`..`) → `dashed=1`; identifying
 *    (`--`) → solid. `data-tw-line-style` ("solid"/"dashed") records
 *    the choice explicitly so d2m doesn't depend on style-substring
 *    matching alone.
 *
 * Cardinality encoding convention:
 *  Mermaid spells each end with a two-character token:
 *    `||`  exactly-one        → drawio label "1..1"
 *    `|o`  zero-or-one (left) / `o|` zero-or-one (right) → "0..1"
 *    `}o`  zero-or-more (left)/ `o{` zero-or-more (right) → "0..N"
 *    `}|`  one-or-more (left) / `|{` one-or-more (right) → "1..N"
 *  We store the original two-character tokens verbatim in
 *  `data-tw-cardinality-left` / `data-tw-cardinality-right` so d2m can
 *  re-emit them byte-for-byte. The human-readable "0..N" forms appear
 *  as `startLabel=` / `endLabel=` style hints for canvas rendering.
 *
 * Round-trip metadata via `data-tw-*`:
 *  - `data-tw-id` on entity cells: preserves the original entity name.
 *  - `data-tw-cardinality-left` / `data-tw-cardinality-right` on
 *    relationship edges: the two-character Mermaid cardinality tokens.
 *  - `data-tw-line-style` on relationship edges: `solid` | `dashed`.
 */

import type { ConversionResult } from '../registry';

// ─── parsed-IR types ────────────────────────────────────────────────────────

/** A Mermaid attribute line: `<type> <name> [<key>]`. */
interface Attribute {
  type: string;
  name: string;
  /** Optional key marker, typically `PK` or `FK`; empty string = none. */
  key: string;
}

interface Entity {
  /** Entity name (Mermaid identifier; preserved verbatim, may be all-caps). */
  id: string;
  attributes: Attribute[];
}

/** A two-character cardinality token at one end of the relationship line. */
type CardToken = '||' | '|o' | 'o|' | '}o' | 'o{' | '}|' | '|{';

interface Relationship {
  left: string;
  right: string;
  leftCard: CardToken;
  rightCard: CardToken;
  /** Identifying (`--`) vs non-identifying (`..`). */
  lineStyle: 'solid' | 'dashed';
  /** Relationship label (after `:`); empty string if absent. */
  label: string;
}

interface Parsed {
  entities: Entity[];
  relationships: Relationship[];
  notes: string[];
}

// ─── parser ─────────────────────────────────────────────────────────────────

const HEADER_RE = /^erDiagram\s*$/;
/**
 * An entity identifier in Mermaid erDiagram. Mermaid is liberal here —
 * we accept letters, digits, underscores, and hyphens, with a letter or
 * underscore lead.
 */
const ENTITY_ID_RE = /[A-Za-z_][A-Za-z0-9_-]*/;

/**
 * Cardinality token. Listed longest-first is unnecessary since all
 * tokens are exactly two characters, but the alternation is anchored
 * to ensure we don't accidentally match `--` or `..`.
 */
const LEFT_CARD_RE = /(\|\||\|o|}o|}\|)/;
const RIGHT_CARD_RE = /(\|\||o\||o\{|\|\{)/;

/**
 * Match a relationship line. Format:
 *   `<left> <left-card><-- or ..><right-card> <right> : <label>?`
 *
 * `--` (two hyphens) = identifying (solid); `..` (two dots) =
 * non-identifying (dashed).
 */
const RELATIONSHIP_RE = new RegExp(
  `^(${ENTITY_ID_RE.source})\\s+${LEFT_CARD_RE.source}(--|\\.\\.)${RIGHT_CARD_RE.source}\\s+(${ENTITY_ID_RE.source})\\s*(?::\\s*(.*))?$`,
);

/** Match an entity-block open `E {`. */
const ENTITY_OPEN_RE = new RegExp(`^(${ENTITY_ID_RE.source})\\s*\\{\\s*$`);

function isCardToken(s: string): s is CardToken {
  return (
    s === '||' ||
    s === '|o' ||
    s === 'o|' ||
    s === '}o' ||
    s === 'o{' ||
    s === '}|' ||
    s === '|{'
  );
}

function parseAttributeLine(line: string): Attribute | null {
  // `<type> <name> [<key>]` with `<key>` typically `PK` or `FK`. We
  // accept any third token (forward-compat) and surface it verbatim.
  const tokens = line.split(/\s+/).filter((t) => t.length > 0);
  if (tokens.length < 2) return null;
  const type = tokens[0];
  const name = tokens[1];
  const key = tokens.length >= 3 ? tokens.slice(2).join(' ') : '';
  return { type, name, key };
}

function parseMermaid(text: string): Parsed {
  const out: Parsed = { entities: [], relationships: [], notes: [] };
  const byId = new Map<string, Entity>();

  function ensureEntity(id: string): Entity {
    const existing = byId.get(id);
    if (existing) return existing;
    const e: Entity = { id, attributes: [] };
    byId.set(id, e);
    out.entities.push(e);
    return e;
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

    // Entity block open: `E {` ... `}`.
    const open = ENTITY_OPEN_RE.exec(line);
    if (open) {
      const ent = ensureEntity(open[1]);
      while (i < lines.length) {
        const inner = lines[i].trim();
        i++;
        if (inner === '}') break;
        if (inner.length === 0) continue;
        if (inner.startsWith('%%')) continue;
        // Tolerate optional trailing `;`.
        const stripped = inner.replace(/;+\s*$/, '');
        const attr = parseAttributeLine(stripped);
        if (attr === null) {
          out.notes.push(`unrecognised attribute line: ${inner}`);
          continue;
        }
        ent.attributes.push(attr);
      }
      continue;
    }

    // Relationship line.
    const rel = RELATIONSHIP_RE.exec(line);
    if (rel) {
      const [, left, leftCardStr, lineMid, rightCardStr, right, rawLabel] = rel;
      if (!isCardToken(leftCardStr) || !isCardToken(rightCardStr)) {
        out.notes.push(`unrecognised cardinality in: ${line}`);
        continue;
      }
      ensureEntity(left);
      ensureEntity(right);
      out.relationships.push({
        left,
        right,
        leftCard: leftCardStr,
        rightCard: rightCardStr,
        lineStyle: lineMid === '--' ? 'solid' : 'dashed',
        label: (rawLabel ?? '').trim(),
      });
      continue;
    }

    out.notes.push(`unrecognised line: ${line}`);
  }

  return out;
}

// ─── XML emission ───────────────────────────────────────────────────────────

const ENTITY_STYLE = 'shape=mxgraph.er.rounded_rect;whiteSpace=wrap;html=1;';
const EDGE_STYLE_SOLID = 'endArrow=ERmany;startArrow=ERone;html=1;';
const EDGE_STYLE_DASHED = 'endArrow=ERmany;startArrow=ERone;dashed=1;html=1;';

/** Map Mermaid cardinality token to a short human label for canvas display. */
function humanCard(card: CardToken): string {
  switch (card) {
    case '||':
      return '1..1';
    case '|o':
    case 'o|':
      return '0..1';
    case '}o':
    case 'o{':
      return '0..N';
    case '}|':
    case '|{':
      return '1..N';
  }
}

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/\n/g, '&#10;');
}

/** Build the value text for an entity cell: entity name + attribute lines. */
function entityValueText(ent: Entity): string {
  const lines: string[] = [ent.id];
  for (const a of ent.attributes) {
    const tail = a.key.length > 0 ? `${a.type} ${a.name} ${a.key}` : `${a.type} ${a.name}`;
    lines.push(tail);
  }
  return lines.join('\n');
}

export function mermaidToDrawio(text: string): ConversionResult {
  const parsed = parseMermaid(text);

  let nextCellId = 2;
  const entityCellId = new Map<string, string>();
  for (const ent of parsed.entities) {
    entityCellId.set(ent.id, String(nextCellId++));
  }

  // Geometry constants — deterministic grid; A5/A6 do not assert
  // positions, only that the cells exist and parent correctly.
  const ENTITY_W = 160;
  const HEADER_H = 32;
  const ATTR_H = 24;
  const ENTITY_GAP_X = 220;
  const LEFT_PAD = 40;
  const TOP_PAD = 40;

  const cells: string[] = [];
  cells.push('<mxCell id="0" />');
  cells.push('<mxCell id="1" parent="0" />');

  parsed.entities.forEach((ent, idx) => {
    const id = entityCellId.get(ent.id);
    if (id === undefined) return;
    const x = LEFT_PAD + idx * ENTITY_GAP_X;
    const y = TOP_PAD;
    const h = HEADER_H + ent.attributes.length * ATTR_H;
    const valueAttr = xmlEscape(entityValueText(ent));
    const idAttr = ` data-tw-id="${xmlEscape(ent.id)}"`;
    cells.push(
      `<mxCell id="${id}" value="${valueAttr}" style="${ENTITY_STYLE}" vertex="1" parent="1"${idAttr}>` +
        `<mxGeometry x="${x}" y="${y}" width="${ENTITY_W}" height="${h}" as="geometry"/>` +
        `</mxCell>`,
    );
  });

  parsed.relationships.forEach((rel) => {
    const srcCellId = entityCellId.get(rel.left);
    const tgtCellId = entityCellId.get(rel.right);
    if (srcCellId === undefined || tgtCellId === undefined) return;
    const edgeId = String(nextCellId++);
    const baseStyle = rel.lineStyle === 'dashed' ? EDGE_STYLE_DASHED : EDGE_STYLE_SOLID;
    const startLabel = humanCard(rel.leftCard);
    const endLabel = humanCard(rel.rightCard);
    const styleWithLabels =
      `${baseStyle}startLabel=${xmlEscape(startLabel)};endLabel=${xmlEscape(endLabel)};`;
    const labelAttr = `value="${xmlEscape(rel.label)}"`;
    cells.push(
      `<mxCell id="${edgeId}" ${labelAttr} style="${styleWithLabels}" edge="1" parent="1" source="${srcCellId}" target="${tgtCellId}" ` +
        `data-tw-cardinality-left="${rel.leftCard}" data-tw-cardinality-right="${rel.rightCard}" ` +
        `data-tw-line-style="${rel.lineStyle}">` +
        `<mxGeometry relative="1" as="geometry"/>` +
        `</mxCell>`,
    );
  });

  const xml =
    `<mxfile host="thousand-words">` +
    `<diagram id="erDiagram" name="ErDiagram">` +
    `<!-- tw:diagram-type=erDiagram -->` +
    `<mxGraphModel dx="800" dy="600" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1">` +
    `<root>` +
    cells.join('') +
    `</root>` +
    `</mxGraphModel>` +
    `</diagram>` +
    `</mxfile>`;

  return { xml, notes: parsed.notes };
}
