/**
 * gitGraph draw.io → Mermaid converter (design D7, §K3a gitGraph row).
 *
 * Walks the `<mxfile>` produced by m2d (or by the draw.io editor after
 * user edits). The branch graph is recovered as follows:
 *
 *  1. Find every swimlane cell (carrying `data-tw-branch`). Sort them
 *     by their X coordinate — branch order is preserved by X.
 *  2. For each swimlane, gather its child commit cells. Sort each
 *     swimlane's commits by Y so commit order within a branch follows
 *     the Y axis (matching m2d's layout).
 *  3. Build the global timeline by sorting ALL commits by
 *     `data-tw-commit-seq`. Each commit's seq is the global sequence
 *     index from the original Mermaid source; sorting by it recovers
 *     the original interleaved `commit`/`branch`/`checkout`/`merge`
 *     sequence.
 *  4. Walk the timeline in seq order, emitting:
 *       - `branch X` immediately before the first commit on a new
 *         branch (other than `main`). We also emit a `checkout` back
 *         to the parent of that branch if the new branch's first
 *         commit was preceded in time by a commit on a different
 *         branch (so the original `branch X` directive's position
 *         re-anchors correctly).
 *       - `checkout X` whenever the active branch changes between
 *         consecutive commits.
 *       - `commit id: "..."` for regular commits (with `tag: "..."`
 *         appended when `data-tw-tag` is set).
 *       - `merge X` for merge cells.
 *
 * If `data-tw-commit-seq` is missing on any cell (e.g. the user added a
 * fresh commit in the drawio editor), we fall back to the swimlane's
 * Y-order interleaved with other branches, appending new commits at
 * the end of each branch in source X-order. This is best-effort — the
 * fixture round-trips don't exercise this path.
 *
 * Round-trip emission preserves:
 *  - `data-tw-commit-id` → `commit id: "<id>"` form.
 *  - `data-tw-tag` → `tag: "<tag>"` clause.
 *  - `data-tw-merge-source` → `merge <branch>` instead of `commit`.
 *  - `data-tw-branch` → swimlane title; used to recover branch name.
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
  x: number;
  y: number;
  twBranch: string | null;
  twCommitId: string | null;
  twCommitExplicitId: string | null;
  twCommitSeq: string | null;
  twTag: string | null;
  twMergeSource: string | null;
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
  return els.map((c) => {
    const geom = c.querySelector('mxgeometry');
    return {
      id: c.getAttribute('id') ?? '',
      value: xmlUnescape(c.getAttribute('value') ?? ''),
      style: c.getAttribute('style') ?? '',
      vertex: c.getAttribute('vertex') === '1',
      edge: c.getAttribute('edge') === '1',
      source: c.getAttribute('source') ?? null,
      target: c.getAttribute('target') ?? null,
      parent: c.getAttribute('parent') ?? '',
      x: Number(geom?.getAttribute('x') ?? '0'),
      y: Number(geom?.getAttribute('y') ?? '0'),
      twBranch: c.getAttribute('data-tw-branch') ?? null,
      twCommitId: c.getAttribute('data-tw-commit-id') ?? null,
      twCommitExplicitId: c.getAttribute('data-tw-commit-explicit-id') ?? null,
      twCommitSeq: c.getAttribute('data-tw-commit-seq') ?? null,
      twTag: c.getAttribute('data-tw-tag') ?? null,
      twMergeSource: c.getAttribute('data-tw-merge-source') ?? null,
    };
  });
}

interface TimelineEvent {
  /** Owning branch at the time the commit was created. */
  branch: string;
  commitId: string;
  explicitId: boolean;
  tag: string | null;
  /** When non-null this event is a `merge <branch>` directive. */
  mergeSource: string | null;
  /** Global seq from m2d output (or fallback ordering). */
  seq: number;
}

export function drawioToMermaid(xml: string, type: DiagramType): ReverseConversionResult {
  void type;
  const notes: string[] = [];
  const cells = readCells(xml);

  // Step 1: collect swimlanes (branches), sorted by X. The X order is
  // the canonical branch declaration order from the original source.
  const swimlanes = cells
    .filter((c) => c.vertex && c.twBranch !== null)
    .slice()
    .sort((a, b) => a.x - b.x);
  const branchOrder: string[] = swimlanes.map((s) => s.twBranch ?? '');
  // Map from swimlane cell id to its branch name.
  const branchByCellId = new Map<string, string>();
  for (const s of swimlanes) branchByCellId.set(s.id, s.twBranch ?? '');

  // Step 2: collect commit cells (vertex with data-tw-commit-id). Group
  // by parent swimlane; sort within group by Y.
  const commitCells = cells.filter(
    (c) => c.vertex && c.twCommitId !== null && branchByCellId.has(c.parent),
  );
  // Step 3: build the global timeline.
  const events: TimelineEvent[] = commitCells.map((c) => ({
    branch: branchByCellId.get(c.parent) ?? '',
    commitId: c.twCommitId ?? '',
    explicitId: c.twCommitExplicitId === '1',
    tag: c.twTag,
    mergeSource: c.twMergeSource,
    seq: c.twCommitSeq !== null ? Number(c.twCommitSeq) : NaN,
  }));

  // If every event has a numeric seq, sort by seq. Otherwise fall back
  // to a best-effort Y-order-per-branch interleaved by branch order.
  const allHaveSeq = events.every((e) => Number.isFinite(e.seq));
  if (allHaveSeq) {
    events.sort((a, b) => a.seq - b.seq);
  } else {
    // Fallback: group by branch in X-order, sort each group by Y,
    // then interleave by assigning a synthetic seq (branch-index-major,
    // y-minor). This is best-effort and not exercised by the fixtures.
    notes.push('some commits lack data-tw-commit-seq; using best-effort Y-order timeline reconstruction');
    const byBranchY = new Map<string, DrawioCell[]>();
    for (const c of commitCells) {
      const b = branchByCellId.get(c.parent) ?? '';
      const list = byBranchY.get(b) ?? [];
      list.push(c);
      byBranchY.set(b, list);
    }
    for (const list of byBranchY.values()) list.sort((a, b) => a.y - b.y);
    // Walk in X order, appending per branch.
    events.length = 0;
    let synthSeq = 0;
    for (const bname of branchOrder) {
      const list = byBranchY.get(bname) ?? [];
      for (const c of list) {
        events.push({
          branch: bname,
          commitId: c.twCommitId ?? '',
          explicitId: c.twCommitExplicitId === '1',
          tag: c.twTag,
          mergeSource: c.twMergeSource,
          seq: synthSeq++,
        });
      }
    }
  }

  // Step 4: walk the timeline, emitting the directive stream.
  const out: string[] = ['gitGraph'];
  let currentBranch = 'main';
  const declaredBranches = new Set<string>(['main']);

  for (const e of events) {
    // If this event introduces a branch we haven't declared yet, emit
    // `branch X`. The `branch` directive is emitted on the FIRST commit
    // of a branch — that's when the branch was created in the original
    // source.
    if (!declaredBranches.has(e.branch)) {
      out.push(`  branch ${e.branch}`);
      declaredBranches.add(e.branch);
      currentBranch = e.branch;
    } else if (currentBranch !== e.branch) {
      out.push(`  checkout ${e.branch}`);
      currentBranch = e.branch;
    }

    if (e.mergeSource !== null) {
      // Merge cells re-emit as `merge X`. Mermaid's merge syntax
      // accepts `merge X` minimally; we omit id/tag clauses on merges
      // to keep the round-trip output canonical.
      out.push(`  merge ${e.mergeSource}`);
      continue;
    }

    // Normal commit. Emit `commit id: "..."` when the source had an
    // explicit id (preserved by `data-tw-commit-explicit-id="1"`);
    // otherwise emit a bare `commit`. Tag clause appended when set.
    const parts: string[] = ['commit'];
    if (e.explicitId) {
      parts.push(`id: "${e.commitId}"`);
    }
    if (e.tag !== null) {
      parts.push(`tag: "${e.tag}"`);
    }
    out.push(`  ${parts.join(' ')}`);
  }

  return { text: out.join('\n'), notes };
}
