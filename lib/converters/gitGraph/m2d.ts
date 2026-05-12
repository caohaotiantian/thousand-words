/**
 * gitGraph Mermaid → draw.io converter (design D5, §K3a gitGraph row,
 * §A5 gitGraph row).
 *
 * Phase 16 covers Mermaid's `gitGraph` first-line token. Mermaid's
 * `gitGraph` is a strictly time-ordered DSL: every line is a
 * directive (`commit`, `branch X`, `checkout X`, `merge X`,
 * `cherry-pick`, ...) executed against a stack-like model where a
 * "current branch" is mutated by `branch` and `checkout`.
 *
 * Shape mapping (§K3a gitGraph row):
 *  - Each branch → swimlane container (vertical orientation, title =
 *    branch name). Branches are laid out horizontally side-by-side in
 *    the order they appear (default branch is `main`).
 *  - Each commit → rectangle inside the appropriate swimlane.
 *    `value` = commit id from `commit id: "..."` (or auto-generated
 *    `c1`/`c2`/... per branch if no id was provided). `data-tw-commit-id`
 *    preserves the user-facing id so the round-trip is lossless.
 *  - `tag: "x"` → `value` becomes `id\n[tag: x]`; the tag itself is
 *    preserved on `data-tw-tag`.
 *  - `merge X` → a special commit cell on the CURRENT branch, with
 *    `data-tw-merge-source="X"`. We additionally emit an incoming edge
 *    from the last commit of branch X.
 *
 * Edges (visual rendering on canvas; d2m drops them and reconstructs
 * the timeline from sequence numbers):
 *  - Parent-commit chain: consecutive commits within a swimlane are
 *    connected by an edge.
 *  - Branch creation: when `branch X` is followed by a commit, an edge
 *    is emitted from the most-recent commit of the BRANCH-CREATION
 *    parent (the branch that was current when `branch X` ran) to the
 *    new branch's first commit.
 *  - Merge: edge from the last commit of the merged-in branch into the
 *    merge cell.
 *
 * Advanced constructs (§3 documented limitations):
 *  - `cherry-pick id: "..."` — dropped + recorded in `notes[]`.
 *  - `orientation: TB` (and `LR`, etc.) — dropped + recorded.
 *  - `%%{init:...}%%` directives — dropped silently (these are styling
 *    front-matter, not graph content).
 *  - Standalone `checkout X` for a branch that was never declared via
 *    `branch X` — dropped + recorded (this is the "checkout outside
 *    normal flow" case).
 *
 * Round-trip metadata via `data-tw-*`:
 *  - `data-tw-branch` on swimlanes: original branch name.
 *  - `data-tw-commit-id` on commit cells: user's commit id (or
 *    auto-generated id when absent).
 *  - `data-tw-commit-explicit-id`: `1` when the source had
 *    `commit id: "..."`, `0` when the id was auto-generated.
 *  - `data-tw-tag` on tagged commits: tag string verbatim.
 *  - `data-tw-merge-source` on merge cells: which branch was merged.
 *  - `data-tw-commit-seq` on commit cells: global sequence number so
 *    d2m reconstructs the interleaved timeline accurately.
 *
 * Layout: deterministic. Each swimlane is `SWIMLANE_W` wide and
 * `SWIMLANE_H` tall; commits stack vertically by their position-within-
 * branch (NOT global seq) so Y-order maps cleanly to commit order
 * within the lane. The Y-coordinate carries the per-branch commit
 * order; the global timeline is recovered via `data-tw-commit-seq`.
 */

import type { ConversionResult } from '../registry';

// ─── parsed IR ──────────────────────────────────────────────────────────────

interface Commit {
  /** Sequential cell-id assigned in DFS order. */
  internalId: string;
  /** User-facing commit id (`"foo"` from `commit id: "foo"`, or generated). */
  commitId: string;
  /** Whether the source had `commit id: "..."` (vs auto-generated). */
  explicitId: boolean;
  /** Tag string from `tag: "..."`, or null. */
  tag: string | null;
  /** Source branch when this is a merge cell, or null. */
  mergeSource: string | null;
  /** Global timeline sequence (0-based across all branches). */
  seq: number;
  /** Owning branch name. */
  branch: string;
}

interface Branch {
  /** Branch name (`main` by default). */
  name: string;
  /** Swimlane cell id (assigned during emission). */
  swimlaneId: string;
  /** Commits owned by this branch, in source order. */
  commits: Commit[];
  /** Branch that was current when this branch was created (for the
   * branch-creation edge). null for the root `main` branch. */
  createdFrom: string | null;
  /** Global seq of the most-recent commit on the createdFrom branch
   * at the moment `branch X` ran. The branch-creation edge sources
   * from THAT commit, not from whatever the parent branch's last
   * commit is at end of file. -1 if the parent branch had no commits
   * yet (rare; we just skip the edge in that case). */
  createdAtParentSeq: number;
}

interface Parsed {
  branches: Branch[];
  commits: Commit[];
  notes: string[];
}

// ─── tokenizer helpers ──────────────────────────────────────────────────────

/**
 * Parse the optional `id: "..."` and `tag: "..."` clauses from a
 * `commit` directive's remainder. Mermaid's grammar allows them in any
 * order; we accept both `commit id: "X" tag: "Y"` and
 * `commit tag: "Y" id: "X"`. The `type:` modifier (NORMAL / REVERSE /
 * HIGHLIGHT) is accepted and dropped — it's a visual hint, not a
 * structural property.
 */
function parseCommitClauses(rest: string): {
  id: string | null;
  tag: string | null;
  typeMod: string | null;
} {
  let id: string | null = null;
  let tag: string | null = null;
  let typeMod: string | null = null;
  // Greedy: pick off id:, tag:, type: clauses in any order.
  let s = rest.trim();
  // Iterate to handle any clause order.
  for (let safety = 0; safety < 8 && s.length > 0; safety++) {
    const idMatch = /^id:\s*"([^"]*)"\s*/.exec(s);
    if (idMatch) {
      id = idMatch[1];
      s = s.slice(idMatch[0].length);
      continue;
    }
    const tagMatch = /^tag:\s*"([^"]*)"\s*/.exec(s);
    if (tagMatch) {
      tag = tagMatch[1];
      s = s.slice(tagMatch[0].length);
      continue;
    }
    const typeMatch = /^type:\s*(\w+)\s*/.exec(s);
    if (typeMatch) {
      typeMod = typeMatch[1];
      s = s.slice(typeMatch[0].length);
      continue;
    }
    break;
  }
  return { id, tag, typeMod };
}

// ─── core parser ────────────────────────────────────────────────────────────

function parseMermaid(text: string): Parsed {
  const notes: string[] = [];
  const rawLines = text.split(/\r?\n/);

  // Skip past the `gitGraph` header line.
  let i = 0;
  while (i < rawLines.length) {
    const t = rawLines[i].trim();
    if (t.length === 0 || t.startsWith('%%')) {
      i++;
      continue;
    }
    // The header may carry inline options: `gitGraph LR:` /
    // `gitGraph TB:` / `gitGraph:` — strip whatever follows the keyword.
    if (t.startsWith('gitGraph')) {
      // Note orientation directive if present.
      const orient = /gitGraph\s+(LR|TB|BT|RL)/.exec(t);
      if (orient) {
        notes.push(`gitGraph orientation '${orient[1]}' dropped (advanced construct per §3)`);
      }
    } else {
      notes.push(`expected 'gitGraph' header, got: ${t}`);
    }
    i++;
    break;
  }

  // Branch registry. `main` is the implicit default branch.
  const branches: Branch[] = [
    { name: 'main', swimlaneId: '', commits: [], createdFrom: null, createdAtParentSeq: -1 },
  ];
  const commits: Commit[] = [];
  const branchByName = new Map<string, Branch>();
  branchByName.set('main', branches[0]);

  let currentBranchName = 'main';
  let nextCellId = 2; // 0 + 1 reserved for diagram root.
  let nextSeq = 0;
  // Per-branch auto-id counter for `commit` without `id:`.
  const autoIdCounters = new Map<string, number>([['main', 0]]);

  function getCurrent(): Branch {
    const b = branchByName.get(currentBranchName);
    if (!b) throw new Error(`internal: missing branch ${currentBranchName}`);
    return b;
  }

  function nextAutoId(branchName: string): string {
    const n = (autoIdCounters.get(branchName) ?? 0) + 1;
    autoIdCounters.set(branchName, n);
    return `c${n}`;
  }

  function newCellId(): string {
    const id = String(nextCellId);
    nextCellId += 1;
    return id;
  }

  for (; i < rawLines.length; i++) {
    const trimmed = rawLines[i].trim();
    if (trimmed.length === 0) continue;
    if (trimmed.startsWith('%%')) continue;

    // `commit` directive (with optional id, tag, type).
    const commitMatch = /^commit\b\s*(.*)$/.exec(trimmed);
    if (commitMatch) {
      const clauses = parseCommitClauses(commitMatch[1]);
      const branch = getCurrent();
      const explicitId = clauses.id !== null;
      const id = clauses.id ?? nextAutoId(branch.name);
      const c: Commit = {
        internalId: newCellId(),
        commitId: id,
        explicitId,
        tag: clauses.tag,
        mergeSource: null,
        seq: nextSeq++,
        branch: branch.name,
      };
      branch.commits.push(c);
      commits.push(c);
      if (clauses.typeMod !== null) {
        notes.push(`commit type modifier '${clauses.typeMod}' on '${id}' dropped (visual hint only)`);
      }
      continue;
    }

    // `branch X` directive.
    const branchMatch = /^branch\s+(\S+)\s*$/.exec(trimmed);
    if (branchMatch) {
      const name = branchMatch[1];
      if (branchByName.has(name)) {
        notes.push(`duplicate branch '${name}' ignored`);
        continue;
      }
      const parent = getCurrent();
      const parentLatestSeq = parent.commits.length > 0 ? parent.commits[parent.commits.length - 1].seq : -1;
      const b: Branch = {
        name,
        swimlaneId: '',
        commits: [],
        createdFrom: parent.name,
        createdAtParentSeq: parentLatestSeq,
      };
      branches.push(b);
      branchByName.set(name, b);
      autoIdCounters.set(name, 0);
      currentBranchName = name;
      continue;
    }

    // `checkout X` directive.
    const checkoutMatch = /^checkout\s+(\S+)\s*$/.exec(trimmed);
    if (checkoutMatch) {
      const name = checkoutMatch[1];
      if (!branchByName.has(name)) {
        notes.push(`checkout '${name}' references unknown branch (dropped — advanced construct per §3)`);
        continue;
      }
      currentBranchName = name;
      continue;
    }

    // `merge X` directive (with optional id, tag).
    const mergeMatch = /^merge\s+(\S+)\s*(.*)$/.exec(trimmed);
    if (mergeMatch) {
      const sourceName = mergeMatch[1];
      const rest = mergeMatch[2];
      if (!branchByName.has(sourceName)) {
        notes.push(`merge '${sourceName}' references unknown branch (dropped)`);
        continue;
      }
      const clauses = parseCommitClauses(rest);
      const branch = getCurrent();
      const explicitId = clauses.id !== null;
      const id = clauses.id ?? nextAutoId(branch.name);
      const c: Commit = {
        internalId: newCellId(),
        commitId: id,
        explicitId,
        tag: clauses.tag,
        mergeSource: sourceName,
        seq: nextSeq++,
        branch: branch.name,
      };
      branch.commits.push(c);
      commits.push(c);
      continue;
    }

    // `cherry-pick id: "..."` — advanced construct, drop + note.
    if (/^cherry-pick\b/.exec(trimmed)) {
      notes.push(`cherry-pick directive dropped (advanced construct per §3): ${trimmed}`);
      continue;
    }

    // `orientation: TB` style directive — advanced construct, drop + note.
    if (/^orientation\b/.exec(trimmed)) {
      notes.push(`orientation directive dropped (advanced construct per §3): ${trimmed}`);
      continue;
    }

    // Unknown directive — record but don't fail.
    notes.push(`unknown gitGraph directive dropped: ${trimmed}`);
  }

  // Assign swimlane ids in branch order.
  for (const b of branches) {
    b.swimlaneId = String(nextCellId);
    nextCellId += 1;
  }

  return { branches, commits, notes };
}

// ─── XML emission ───────────────────────────────────────────────────────────

const SWIMLANE_STYLE =
  'swimlane;html=1;startSize=30;horizontal=0;fontStyle=1;fontSize=12;whiteSpace=wrap;';
const COMMIT_STYLE = 'rounded=0;whiteSpace=wrap;html=1;fillColor=#dae8fc;strokeColor=#6c8ebf;';
const MERGE_STYLE = 'rounded=0;whiteSpace=wrap;html=1;fillColor=#d5e8d4;strokeColor=#82b366;';
const PARENT_EDGE_STYLE = 'endArrow=classic;html=1;rounded=0;';
const MERGE_EDGE_STYLE = 'endArrow=classic;html=1;rounded=0;dashed=1;';

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/\n/g, '&#10;');
}

const SWIMLANE_W = 220;
const SWIMLANE_H = 600;
const SWIMLANE_GAP = 40;
const COMMIT_W = 140;
const COMMIT_H = 40;
const COMMIT_ROW_Y = 70;
const FIRST_COMMIT_Y = 50;

export function mermaidToDrawio(text: string): ConversionResult {
  const parsed = parseMermaid(text);

  const cells: string[] = [];
  cells.push('<mxCell id="0" />');
  cells.push('<mxCell id="1" parent="0" />');

  // Emit each swimlane container in branch order. X grows linearly so
  // d2m can recover branch order by sorting swimlanes by X.
  parsed.branches.forEach((b, idx) => {
    const x = idx * (SWIMLANE_W + SWIMLANE_GAP);
    cells.push(
      `<mxCell id="${b.swimlaneId}" value="${xmlEscape(b.name)}" style="${SWIMLANE_STYLE}" vertex="1" parent="1" data-tw-branch="${xmlEscape(b.name)}">` +
        `<mxGeometry x="${x}" y="0" width="${SWIMLANE_W}" height="${SWIMLANE_H}" as="geometry"/>` +
        `</mxCell>`,
    );
  });

  // Emit commit cells inside their parent swimlane. The cell `x` is
  // relative to the swimlane (since drawio swimlane children use
  // container-relative coordinates).
  for (const b of parsed.branches) {
    b.commits.forEach((c, rowIdx) => {
      const x = (SWIMLANE_W - COMMIT_W) / 2;
      const y = FIRST_COMMIT_Y + rowIdx * COMMIT_ROW_Y;
      const value =
        c.tag !== null ? `${c.commitId}\n[tag: ${c.tag}]` : c.commitId;
      const style = c.mergeSource !== null ? MERGE_STYLE : COMMIT_STYLE;
      const attrs: string[] = [];
      attrs.push(` data-tw-commit-id="${xmlEscape(c.commitId)}"`);
      attrs.push(` data-tw-commit-explicit-id="${c.explicitId ? '1' : '0'}"`);
      attrs.push(` data-tw-commit-seq="${c.seq}"`);
      if (c.tag !== null) attrs.push(` data-tw-tag="${xmlEscape(c.tag)}"`);
      if (c.mergeSource !== null)
        attrs.push(` data-tw-merge-source="${xmlEscape(c.mergeSource)}"`);
      cells.push(
        `<mxCell id="${c.internalId}" value="${xmlEscape(value)}" style="${style}" vertex="1" parent="${b.swimlaneId}"${attrs.join('')}>` +
          `<mxGeometry x="${x}" y="${y}" width="${COMMIT_W}" height="${COMMIT_H}" as="geometry"/>` +
          `</mxCell>`,
      );
    });
  }

  // Emit edges:
  //  - Parent-commit chain within each branch.
  //  - Branch-creation edge from the parent branch's createdAtParentSeq
  //    commit to the new branch's FIRST commit.
  //  - Merge incoming edges from the merged-in branch's last commit
  //    (last commit BEFORE this merge in global timeline) to the merge
  //    cell.
  let nextEdgeId = 10000;
  function makeEdgeId(): string {
    const id = `e${nextEdgeId++}`;
    return id;
  }
  function findCommitBySeq(seq: number): Commit | undefined {
    return parsed.commits.find((c) => c.seq === seq);
  }

  for (const b of parsed.branches) {
    // Parent-commit chain within this branch.
    for (let k = 1; k < b.commits.length; k++) {
      const prev = b.commits[k - 1];
      const cur = b.commits[k];
      cells.push(
        `<mxCell id="${makeEdgeId()}" style="${PARENT_EDGE_STYLE}" edge="1" parent="1" source="${prev.internalId}" target="${cur.internalId}">` +
          `<mxGeometry relative="1" as="geometry"/>` +
          `</mxCell>`,
      );
    }
    // Branch-creation edge: the parent branch's commit at createdAtParentSeq
    // points to this branch's first commit.
    if (b.createdFrom !== null && b.commits.length > 0 && b.createdAtParentSeq >= 0) {
      const parentCommit = findCommitBySeq(b.createdAtParentSeq);
      if (parentCommit !== undefined) {
        cells.push(
          `<mxCell id="${makeEdgeId()}" style="${PARENT_EDGE_STYLE}" edge="1" parent="1" source="${parentCommit.internalId}" target="${b.commits[0].internalId}">` +
            `<mxGeometry relative="1" as="geometry"/>` +
            `</mxCell>`,
        );
      }
    }
  }

  // Merge incoming edges: for each merge commit, find the most-recent
  // commit on the merged-in branch in global timeline order (i.e. the
  // commit on that branch whose seq is largest and still less than the
  // merge commit's seq).
  for (const c of parsed.commits) {
    if (c.mergeSource === null) continue;
    const sourceBranch = parsed.branches.find((b) => b.name === c.mergeSource);
    if (!sourceBranch) continue;
    let last: Commit | undefined;
    for (const sc of sourceBranch.commits) {
      if (sc.seq < c.seq) last = sc;
    }
    if (last !== undefined) {
      cells.push(
        `<mxCell id="${makeEdgeId()}" style="${MERGE_EDGE_STYLE}" edge="1" parent="1" source="${last.internalId}" target="${c.internalId}">` +
          `<mxGeometry relative="1" as="geometry"/>` +
          `</mxCell>`,
      );
    }
  }

  const xml =
    `<mxfile host="thousand-words">` +
    `<diagram id="gitGraphDiagram" name="GitGraph">` +
    `<mxGraphModel dx="800" dy="600" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1">` +
    `<root>` +
    cells.join('') +
    `</root>` +
    `</mxGraphModel>` +
    `</diagram>` +
    `</mxfile>`;

  return { xml, notes: parsed.notes };
}
