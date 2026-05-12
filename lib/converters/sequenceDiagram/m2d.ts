/**
 * sequenceDiagram Mermaid → draw.io converter (design D5, §K3a
 * sequenceDiagram row, §A5 sequenceDiagram row).
 *
 * Parsing strategy (decision documented per Phase 10 task brief): we
 * use a **hand-rolled regex parser**. `@mermaid-js/parser` v0.3.x does
 * NOT expose `sequenceDiagram` in its typed `parse(...)` overloads
 * (exposed types are `info | packet | pie | architecture | gitGraph`),
 * so we parse the documented A5 construct set directly — same approach
 * Phase 7 took for flowchart.
 *
 * Output shape (per §K3a sequenceDiagram row):
 *  - Participants & actors → `<mxCell vertex="1" style="shape=umlLifeline;...">`.
 *    Actors are tagged with `data-tw-actor="1"` so d2m can re-emit
 *    `actor` vs `participant`. Participant display label may differ
 *    from the identifier (`participant A as Alice`) — both are
 *    preserved.
 *  - Messages → edges. Arrow style → drawio edge style:
 *      `->>`  → `endArrow=classic;html=1;`              (sync solid)
 *      `-->>` → `endArrow=open;dashed=1;html=1;`        (async dashed)
 *      `->`   → `endArrow=open;html=1;`                 (sync open)
 *      `-->`  → `endArrow=open;dashed=1;html=1;`        (async open)
 *  - Self-messages (`A->>A`) → edge with source === target plus
 *    `exitX/exitY/entryX/entryY` offsets so drawio renders a visible
 *    loop instead of a degenerate zero-length edge.
 *  - `Note over X` / `Note left of X` / `Note right of X` → rectangle
 *    with `shape=note;...` overlapping the referenced lifeline. The
 *    placement (`over`/`left of`/`right of`) is recorded on a
 *    `data-tw-note-pos` attribute so d2m can re-emit the matching form.
 *  - `loop` / `alt` (with optional `else`) / `opt` / `par` / `critical`
 *    / `break` / `rect` blocks → `swimlane` containers spanning the
 *    enclosed participants. The container `value` is the block kind
 *    plus its header text (e.g. `loop every minute`). Messages and
 *    notes that fall inside a block get the container as `parent`.
 *    A `data-tw-block-kind` attribute records the original block kind
 *    so d2m can re-emit it. For `alt`, the `else` clause is recorded
 *    in a `data-tw-else` attribute (and a child note marks the
 *    split point).
 *  - `activate X` / `deactivate X`: v1 records these in `notes[]` only
 *    — we do not draw activation rectangles. This is a documented
 *    limitation (round-trip still holds via canonicalize which
 *    treats activate/deactivate as non-structural noise).
 *
 * Layout (deterministic grid; A5 / A6 do NOT assert positions, so the
 * exact values are not load-bearing — drawio re-lays out on open if
 * desired):
 *  - Participants: 160px apart on the X-axis, lifeline width 100, height
 *    big enough to span all messages.
 *  - Messages: every 40px on the Y-axis in declaration order.
 */

import type { ConversionResult } from '../registry';

type ArrowKind = 'sync-solid' | 'sync-open' | 'async-dashed' | 'async-open';

interface Participant {
  /** Mermaid identifier (e.g. `A`). */
  id: string;
  /** Display label — may differ from id via `as Label`. Defaults to id. */
  label: string;
  /** True for `actor X`, false for `participant X`. */
  isActor: boolean;
}

interface MessageStep {
  kind: 'message';
  source: string;
  target: string;
  label: string;
  arrow: ArrowKind;
}

interface NoteStep {
  kind: 'note';
  /** `over` | `left` | `right`. */
  position: 'over' | 'left' | 'right';
  /** For `over`, one or two participants. For left/right, exactly one. */
  participants: string[];
  text: string;
}

interface BlockOpenStep {
  kind: 'block-open';
  /** `loop` | `alt` | `opt` | `par` | `critical` | `break` | `rect`. */
  blockKind: string;
  /** The header text after the keyword (`every minute`, `success`, ...). */
  title: string;
}

interface BlockElseStep {
  kind: 'block-else';
  /** Text after `else` (may be empty). */
  title: string;
}

interface BlockCloseStep {
  kind: 'block-close';
}

type Step = MessageStep | NoteStep | BlockOpenStep | BlockElseStep | BlockCloseStep;

interface Parsed {
  participants: Participant[];
  steps: Step[];
  notes: string[];
}

// ─── tokenization helpers ───────────────────────────────────────────────────

const HEADER_RE = /^sequenceDiagram\s*$/;

const BLOCK_KEYWORDS = new Set<string>([
  'loop',
  'alt',
  'opt',
  'par',
  'critical',
  'break',
  'rect',
]);

/**
 * Parse a participant or actor declaration. Forms:
 *   `participant A`
 *   `participant A as Alice`
 *   `actor A`
 *   `actor A as Alice`
 */
function parseParticipantLine(
  line: string,
): { id: string; label: string; isActor: boolean } | null {
  const m = /^(participant|actor)\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?:as\s+(.+))?$/.exec(line);
  if (!m) return null;
  const isActor = m[1] === 'actor';
  const id = m[2];
  const label = (m[3] ?? id).trim();
  return { id, label, isActor };
}

/**
 * Parse a message line. Supported arrows:
 *   `->>`  sync solid
 *   `-->>` async dashed
 *   `->`   sync open
 *   `-->`  async open
 *
 * Returns null if the line is not a message.
 */
function parseMessageLine(line: string): MessageStep | null {
  // Longest-arrow-first to avoid `->>` matching as `->` + `>`.
  const re =
    /^([A-Za-z_][A-Za-z0-9_]*)\s*(-->>|->>|-->|->)\s*([A-Za-z_][A-Za-z0-9_]*)\s*(?::\s*(.*))?$/;
  const m = re.exec(line);
  if (!m) return null;
  const [, src, arrowToken, tgt, rawLabel] = m;
  let arrow: ArrowKind;
  switch (arrowToken) {
    case '->>':
      arrow = 'sync-solid';
      break;
    case '-->>':
      arrow = 'async-dashed';
      break;
    case '->':
      arrow = 'sync-open';
      break;
    case '-->':
      arrow = 'async-open';
      break;
    default:
      return null;
  }
  return {
    kind: 'message',
    source: src,
    target: tgt,
    label: (rawLabel ?? '').trim(),
    arrow,
  };
}

/**
 * Parse a `Note over|left of|right of` line.
 *   `Note over A: text`
 *   `Note over A,B: text`
 *   `Note left of A: text`
 *   `Note right of B: text`
 */
function parseNoteLine(line: string): NoteStep | null {
  const m = /^Note\s+(over|left of|right of)\s+([A-Za-z_][A-Za-z0-9_,\s]*?)\s*:\s*(.*)$/.exec(line);
  if (!m) return null;
  const posRaw = m[1];
  const participantsRaw = m[2];
  const text = m[3].trim();
  let position: 'over' | 'left' | 'right';
  if (posRaw === 'over') position = 'over';
  else if (posRaw === 'left of') position = 'left';
  else position = 'right';
  const participants = participantsRaw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (participants.length === 0) return null;
  return { kind: 'note', position, participants, text };
}

// ─── main parser ────────────────────────────────────────────────────────────

function parseMermaid(text: string): Parsed {
  const out: Parsed = { participants: [], steps: [], notes: [] };
  const seenParticipants = new Map<string, Participant>();

  /** Ensure an entity is registered as a participant (auto-create if
   * the message line referenced it without a preceding `participant`
   * declaration). */
  function ensureParticipant(id: string): void {
    if (seenParticipants.has(id)) return;
    const p: Participant = { id, label: id, isActor: false };
    seenParticipants.set(id, p);
    out.participants.push(p);
  }

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.length === 0) continue;
    if (line.startsWith('%%')) continue;
    if (HEADER_RE.test(line)) continue;

    // Participant / actor declaration.
    const pm = parseParticipantLine(line);
    if (pm) {
      const existing = seenParticipants.get(pm.id);
      if (existing) {
        // A later `participant A as X` upgrades label / actor flag.
        if (pm.label !== pm.id) existing.label = pm.label;
        if (pm.isActor) existing.isActor = true;
      } else {
        const p: Participant = { id: pm.id, label: pm.label, isActor: pm.isActor };
        seenParticipants.set(pm.id, p);
        out.participants.push(p);
      }
      continue;
    }

    // activate / deactivate — record as notes, not drawn in v1.
    if (line.startsWith('activate ') || line.startsWith('deactivate ')) {
      out.notes.push(`activation directive not drawn in v1: ${line}`);
      continue;
    }

    // Note.
    const noteStep = parseNoteLine(line);
    if (noteStep) {
      for (const p of noteStep.participants) ensureParticipant(p);
      out.steps.push(noteStep);
      continue;
    }

    // `end` — close current block.
    if (line === 'end') {
      out.steps.push({ kind: 'block-close' });
      continue;
    }

    // `else <title>` — alternate branch within an `alt` block.
    if (line === 'else' || line.startsWith('else ')) {
      const title = line === 'else' ? '' : line.slice('else '.length).trim();
      out.steps.push({ kind: 'block-else', title });
      continue;
    }

    // Block-open keywords: loop / alt / opt / par / critical / break / rect.
    const firstWord = line.split(/\s+/, 1)[0];
    if (BLOCK_KEYWORDS.has(firstWord)) {
      const title = line.slice(firstWord.length).trim();
      out.steps.push({ kind: 'block-open', blockKind: firstWord, title });
      continue;
    }

    // Message line.
    const msg = parseMessageLine(line);
    if (msg) {
      ensureParticipant(msg.source);
      ensureParticipant(msg.target);
      out.steps.push(msg);
      continue;
    }

    out.notes.push(`unrecognised line: ${line}`);
  }

  return out;
}

// ─── XML emission ───────────────────────────────────────────────────────────

const LIFELINE_STYLE_BASE = 'shape=umlLifeline;perimeter=lifelinePerimeter;whiteSpace=wrap;html=1;';
const NOTE_STYLE_BASE = 'shape=note;whiteSpace=wrap;html=1;';
const BLOCK_STYLE_BASE = 'swimlane;whiteSpace=wrap;html=1;collapsible=0;';

const EDGE_STYLE_FOR_ARROW: Record<ArrowKind, string> = {
  'sync-solid': 'endArrow=classic;html=1;',
  'sync-open': 'endArrow=open;html=1;',
  'async-dashed': 'endArrow=open;dashed=1;html=1;',
  'async-open': 'endArrow=open;html=1;',
};

const SELF_EDGE_GEOMETRY_STYLE =
  'exitX=1;exitY=0.25;exitDx=0;exitDy=0;entryX=1;entryY=0.75;entryDx=0;entryDy=0;';

/** XML-escape a string for use inside an attribute value or element content. */
function xmlEscape(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Build the title shown on a block swimlane (`loop every minute`,
 * `alt success`, `opt logged in`). For block kinds without a title
 * (`alt` with empty `else`), fall back to the kind alone. */
function blockSwimlaneTitle(kind: string, title: string): string {
  return title ? `${kind} ${title}` : kind;
}

export function mermaidToDrawio(text: string): ConversionResult {
  const parsed = parseMermaid(text);

  // Allocate stable drawio cell ids starting at 2 (0 + 1 are reserved).
  let nextCellId = 2;
  const cellIdFor = new Map<string, string>();
  function lifelineCellId(participantId: string): string {
    const existing = cellIdFor.get(participantId);
    if (existing) return existing;
    const id = String(nextCellId++);
    cellIdFor.set(participantId, id);
    return id;
  }

  // ─── geometry constants ────────────────────────────────────────────────
  const LIFELINE_W = 100;
  const LIFELINE_H = 40; // header rectangle (umlLifeline draws the dashed line below)
  const PARTICIPANT_GAP_X = 160;
  const PARTICIPANT_LEFT_PAD = 40;
  const MESSAGE_ROW_H = 40;
  const FIRST_MESSAGE_Y = LIFELINE_H + 40;

  // Pre-allocate cell ids for all participants so message edges can
  // reference them by drawio id later. Lifeline height is computed
  // from the total number of message+note rows so the dashed line
  // spans the whole diagram.
  for (const p of parsed.participants) lifelineCellId(p.id);

  // Count "rows" — every message or note advances Y by one row, even
  // if it sits inside a block. Block-open / block-close themselves do
  // not advance Y; their swimlane just visually wraps the inner rows.
  let rowCount = 0;
  for (const step of parsed.steps) {
    if (step.kind === 'message' || step.kind === 'note') rowCount++;
  }
  const lifelineTotalH = FIRST_MESSAGE_Y + Math.max(rowCount, 1) * MESSAGE_ROW_H + 20;

  const cells: string[] = [];
  cells.push('<mxCell id="0" />');
  cells.push('<mxCell id="1" parent="0" />');

  // Emit lifeline cells (parent=1).
  parsed.participants.forEach((p, idx) => {
    const id = lifelineCellId(p.id);
    const x = PARTICIPANT_LEFT_PAD + idx * PARTICIPANT_GAP_X;
    const actorAttr = p.isActor ? ' data-tw-actor="1"' : '';
    const valueAttr = xmlEscape(p.label);
    const tlIdAttr = ` data-tw-id="${xmlEscape(p.id)}"`;
    cells.push(
      `<mxCell id="${id}" value="${valueAttr}" style="${LIFELINE_STYLE_BASE}" vertex="1" parent="1"${actorAttr}${tlIdAttr}>` +
        `<mxGeometry x="${x}" y="40" width="${LIFELINE_W}" height="${lifelineTotalH}" as="geometry"/>` +
        `</mxCell>`,
    );
  });

  // Walk steps. Maintain a stack of currently-open block cell ids
  // (their drawio cell ids) so messages/notes inside a block get the
  // container as their `parent`. `null` = top-level (parent = 1).
  interface OpenBlock {
    cellId: string;
    /** Indices in `parsed.steps` that delimit this block (open inclusive,
     * close exclusive). Used to compute the swimlane extent post-hoc. */
    openIdx: number;
    /** Y at which the block opened (top of its swimlane). */
    yStart: number;
    /** Total rows the block contains so far. */
    rows: number;
    /** Min and max participant index for X extent. */
    minPx: number;
    maxPx: number;
    /** Current alt-else state, if applicable. */
    elseTitle: string | null;
  }
  const stack: OpenBlock[] = [];
  const participantIndex = new Map<string, number>();
  parsed.participants.forEach((p, i) => participantIndex.set(p.id, i));

  function currentParentCell(): string {
    return stack.length > 0 ? stack[stack.length - 1].cellId : '1';
  }
  function noteRow(): number {
    // The Y of the next message/note row.
    return FIRST_MESSAGE_Y + currentRowOffset * MESSAGE_ROW_H;
  }
  let currentRowOffset = 0; // 0-based message/note row index for Y placement.

  // Buffered cells per step so we can patch swimlane geometry once the
  // block-close arrives. The simplest approach is two passes: first
  // build cell descriptors with placeholder geometry, then emit them.
  interface CellSpec {
    /** Tag string already serialised; final geometry is patched at end. */
    serialise: () => string;
  }
  const specs: CellSpec[] = [];

  function recordParticipantBounds(block: OpenBlock, pid: string): void {
    const pIdx = participantIndex.get(pid);
    if (pIdx === undefined) return;
    if (pIdx < block.minPx) block.minPx = pIdx;
    if (pIdx > block.maxPx) block.maxPx = pIdx;
  }

  for (let i = 0; i < parsed.steps.length; i++) {
    const step = parsed.steps[i];

    if (step.kind === 'block-open') {
      const id = String(nextCellId++);
      const block: OpenBlock = {
        cellId: id,
        openIdx: i,
        yStart: noteRow() - 16,
        rows: 0,
        minPx: parsed.participants.length, // start beyond the end so first row narrows it
        maxPx: -1,
        elseTitle: null,
      };
      const parent = currentParentCell();
      stack.push(block);
      const title = blockSwimlaneTitle(step.blockKind, step.title);
      specs.push({
        serialise: () => {
          const allParticipantsSpan = block.minPx > block.maxPx;
          const minIdx = allParticipantsSpan ? 0 : block.minPx;
          const maxIdx = allParticipantsSpan
            ? Math.max(parsed.participants.length - 1, 0)
            : block.maxPx;
          const x = PARTICIPANT_LEFT_PAD + minIdx * PARTICIPANT_GAP_X - 20;
          const width =
            (maxIdx - minIdx) * PARTICIPANT_GAP_X + LIFELINE_W + 40;
          const height = Math.max(block.rows, 1) * MESSAGE_ROW_H + 40;
          const elseAttr =
            block.elseTitle !== null ? ` data-tw-else="${xmlEscape(block.elseTitle)}"` : '';
          return (
            `<mxCell id="${id}" value="${xmlEscape(title)}" style="${BLOCK_STYLE_BASE}" vertex="1" parent="${parent}" data-tw-block-kind="${xmlEscape(step.blockKind)}"${elseAttr}>` +
            `<mxGeometry x="${x}" y="${block.yStart}" width="${width}" height="${height}" as="geometry"/>` +
            `</mxCell>`
          );
        },
      });
      continue;
    }

    if (step.kind === 'block-else') {
      // Record the else clause on the currently open block (the topmost
      // one). The data-tw-else attribute on the swimlane records the
      // title; an invisible marker cell records the row split point so
      // d2m can re-emit the `else` line between the right pair of
      // messages.
      const top = stack[stack.length - 1];
      if (top) {
        top.elseTitle = step.title;
        const markerId = String(nextCellId++);
        const parent = top.cellId;
        // Place the marker slightly above the next message row so that
        // d2m's y-sort emits `else <title>` BEFORE the message that
        // follows it (otherwise a marker and a message at the same y
        // could swap depending on emission order).
        const yPos = noteRow() - 1;
        const titleAttr = xmlEscape(step.title);
        specs.push({
          serialise: () =>
            `<mxCell id="${markerId}" value="" style="invisible=1;" vertex="1" parent="${parent}" data-tw-else-title="${titleAttr}" data-tw-y="${yPos}">` +
            `<mxGeometry x="0" y="${yPos}" width="1" height="1" as="geometry"/>` +
            `</mxCell>`,
        });
      }
      continue;
    }

    if (step.kind === 'block-close') {
      stack.pop();
      continue;
    }

    if (step.kind === 'message') {
      const srcId = lifelineCellId(step.source);
      const tgtId = lifelineCellId(step.target);
      const edgeId = String(nextCellId++);
      const parent = currentParentCell();
      const arrowStyle = EDGE_STYLE_FOR_ARROW[step.arrow];
      const selfStyle = step.source === step.target ? SELF_EDGE_GEOMETRY_STYLE : '';
      const valueAttr = xmlEscape(step.label);
      const yPos = noteRow();
      specs.push({
        serialise: () =>
          `<mxCell id="${edgeId}" value="${valueAttr}" style="${arrowStyle}${selfStyle}" edge="1" parent="${parent}" source="${srcId}" target="${tgtId}" data-tw-y="${yPos}">` +
          `<mxGeometry relative="1" as="geometry"/>` +
          `</mxCell>`,
      });
      // Update enclosing-block bounds for both endpoints.
      for (const block of stack) {
        block.rows++;
        recordParticipantBounds(block, step.source);
        recordParticipantBounds(block, step.target);
      }
      currentRowOffset++;
      continue;
    }

    if (step.kind === 'note') {
      const noteId = String(nextCellId++);
      const parent = currentParentCell();
      const yPos = noteRow();
      const refIdx = step.participants
        .map((pid) => participantIndex.get(pid) ?? 0)
        .reduce((a, b) => Math.min(a, b), Number.POSITIVE_INFINITY);
      const refIdxMax = step.participants
        .map((pid) => participantIndex.get(pid) ?? 0)
        .reduce((a, b) => Math.max(a, b), Number.NEGATIVE_INFINITY);
      const baseX = PARTICIPANT_LEFT_PAD + refIdx * PARTICIPANT_GAP_X;
      let x = baseX;
      let width = LIFELINE_W;
      if (step.position === 'over') {
        x = baseX - 10;
        width = (refIdxMax - refIdx) * PARTICIPANT_GAP_X + LIFELINE_W + 20;
      } else if (step.position === 'left') {
        x = baseX - LIFELINE_W - 20;
        width = LIFELINE_W;
      } else if (step.position === 'right') {
        x = baseX + LIFELINE_W + 20;
        width = LIFELINE_W;
      }
      const partsAttr = step.participants.join(',');
      const valueAttr = xmlEscape(step.text);
      const positionAttr = step.position;
      specs.push({
        serialise: () =>
          `<mxCell id="${noteId}" value="${valueAttr}" style="${NOTE_STYLE_BASE}" vertex="1" parent="${parent}" data-tw-note-pos="${positionAttr}" data-tw-note-parts="${xmlEscape(partsAttr)}">` +
          `<mxGeometry x="${x}" y="${yPos}" width="${width}" height="30" as="geometry"/>` +
          `</mxCell>`,
      });
      for (const block of stack) {
        block.rows++;
        for (const p of step.participants) recordParticipantBounds(block, p);
      }
      currentRowOffset++;
      continue;
    }
  }

  // Serialise all spec cells now (block swimlanes need finalised
  // dimensions, computed by the closures above on demand).
  for (const spec of specs) cells.push(spec.serialise());

  // Diagram-level metadata. Participant declaration order is preserved
  // in the lifeline cells' ids (numeric ascending). For round-trip we
  // need to know which lifelines were declared as `actor` (recorded on
  // each cell via `data-tw-actor`) and which block was `alt`+`else`
  // (recorded via `data-tw-block-kind` + `data-tw-else`). No further
  // diagram-level metadata is required.

  const xml =
    `<mxfile host="thousand-words">` +
    `<diagram id="sequenceDiagram" name="SequenceDiagram">` +
    `<!-- tw:diagram-type=sequenceDiagram -->` +
    `<mxGraphModel dx="800" dy="600" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1">` +
    `<root>` +
    cells.join('') +
    `</root>` +
    `</mxGraphModel>` +
    `</diagram>` +
    `</mxfile>`;

  return { xml, notes: parsed.notes };
}
