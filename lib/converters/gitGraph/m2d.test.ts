/**
 * Acceptance A5 (gitGraph row) — Mermaid → draw.io conversion.
 *
 * Phase 16 covers Mermaid `gitGraph` per design §K3a gitGraph row
 * (rectangles for commits, swimlane container for each branch, edges
 * for parent-commit and merge relations; commit ID in `value`, branch
 * name in parent swimlane title; round-trip preserves branch order via
 * swimlane X-order and commit order via Y coord within swimlane) and
 * §A5 gitGraph row (≥4 fixtures: simple commits, branch + merge, tag,
 * multiple branches; advanced constructs cherry-pick / out-of-flow
 * checkout / orientation directives are dropped and recorded in
 * notes[] per §3 — not asserted by A5).
 *
 * Per A5 (i)-(v) per fixture:
 *  (i)   produced XML is well-formed (starts with `<mxfile>`, contains
 *        `<mxGraphModel>`).
 *  (ii)  expected cell `id`/`vertex`/`edge`/`source`/`target` attrs;
 *        each branch is a swimlane, each commit is a rectangle.
 *  (iii) expected `value` text (HTML-decoded) — commit id (plus
 *        `[tag: x]` for tagged commits, swimlane title = branch name).
 *  (iv)  parent-child preserved — every commit cell parents to its
 *        branch's swimlane cell.
 *  (v)   `notes[]` is an array (may be empty).
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse as parseHtml } from 'node-html-parser';
import { mermaidToDrawio } from './m2d';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIX = join(HERE, '__fixtures__', 'm2d');

function read(name: string): string {
  return readFileSync(join(FIX, name), 'utf-8');
}

interface CellInfo {
  id: string;
  vertex: boolean;
  edge: boolean;
  source: string | null;
  target: string | null;
  value: string | null;
  style: string | null;
  parent: string | null;
  twBranch: string | null;
  twCommitId: string | null;
  twTag: string | null;
  twMergeSource: string | null;
  twCommitSeq: string | null;
}

function decode(s: string | null): string | null {
  if (s === null) return null;
  return s
    .replace(/&#10;/g, '\n')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"');
}

function parseCells(xml: string): CellInfo[] {
  const root = parseHtml(xml);
  const cells = root.querySelectorAll('mxcell');
  return cells.map((c) => ({
    id: c.getAttribute('id') ?? '',
    vertex: c.getAttribute('vertex') === '1',
    edge: c.getAttribute('edge') === '1',
    source: c.getAttribute('source') ?? null,
    target: c.getAttribute('target') ?? null,
    value: decode(c.getAttribute('value') ?? null),
    style: c.getAttribute('style') ?? null,
    parent: c.getAttribute('parent') ?? null,
    twBranch: c.getAttribute('data-tw-branch') ?? null,
    twCommitId: c.getAttribute('data-tw-commit-id') ?? null,
    twTag: c.getAttribute('data-tw-tag') ?? null,
    twMergeSource: c.getAttribute('data-tw-merge-source') ?? null,
    twCommitSeq: c.getAttribute('data-tw-commit-seq') ?? null,
  }));
}

function swimlaneByBranch(cells: CellInfo[], branch: string): CellInfo | undefined {
  return cells.find((c) => c.vertex && c.twBranch === branch);
}

function commitByCommitId(cells: CellInfo[], commitId: string): CellInfo | undefined {
  return cells.find((c) => c.vertex && c.twCommitId === commitId);
}

describe('gitGraph Mermaid → draw.io (A5)', () => {
  it('01-simple-commits: single branch with three commits', () => {
    const { xml, notes } = mermaidToDrawio(read('01-simple-commits.mmd'));
    expect(xml.startsWith('<mxfile')).toBe(true);
    expect(xml).toContain('<mxGraphModel');
    expect(Array.isArray(notes)).toBe(true);
    expect(notes).toEqual([]);

    const cells = parseCells(xml);
    const main = swimlaneByBranch(cells, 'main');
    expect(main).toBeDefined();
    expect(main?.value).toBe('main');
    // Swimlane styling — vertical orientation container.
    expect(main?.style ?? '').toMatch(/swimlane/);

    const init = commitByCommitId(cells, 'init');
    const second = commitByCommitId(cells, 'second');
    const third = commitByCommitId(cells, 'third');
    expect(init).toBeDefined();
    expect(second).toBeDefined();
    expect(third).toBeDefined();

    // Commits are rectangles parented to the main swimlane.
    for (const c of [init, second, third]) {
      expect(c?.parent).toBe(main?.id);
      expect(c?.style ?? '').toMatch(/rounded=0/);
    }
    expect(init?.value).toBe('init');
    expect(second?.value).toBe('second');
    expect(third?.value).toBe('third');

    // Parent-commit edges chain init → second → third.
    const edges = cells.filter((c) => c.edge);
    expect(edges.length).toBe(2);
    const sources = edges.map((e) => e.source);
    const targets = edges.map((e) => e.target);
    expect(sources).toEqual([init?.id, second?.id]);
    expect(targets).toEqual([second?.id, third?.id]);

    // Sequence numbers are monotonic.
    expect(Number(init?.twCommitSeq)).toBe(0);
    expect(Number(second?.twCommitSeq)).toBe(1);
    expect(Number(third?.twCommitSeq)).toBe(2);
  });

  it('02-branch-and-merge: branch, commits on branch, merge back', () => {
    const { xml, notes } = mermaidToDrawio(read('02-branch-and-merge.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    expect(notes).toEqual([]);

    const cells = parseCells(xml);
    const main = swimlaneByBranch(cells, 'main');
    const feature = swimlaneByBranch(cells, 'feature');
    expect(main).toBeDefined();
    expect(feature).toBeDefined();
    expect(main?.value).toBe('main');
    expect(feature?.value).toBe('feature');

    const init = commitByCommitId(cells, 'init');
    const feat1 = commitByCommitId(cells, 'feat1');
    const feat2 = commitByCommitId(cells, 'feat2');
    const main2 = commitByCommitId(cells, 'main2');
    expect(init).toBeDefined();
    expect(feat1).toBeDefined();
    expect(feat2).toBeDefined();
    expect(main2).toBeDefined();

    // init, main2 → main swimlane; feat1, feat2 → feature swimlane.
    expect(init?.parent).toBe(main?.id);
    expect(main2?.parent).toBe(main?.id);
    expect(feat1?.parent).toBe(feature?.id);
    expect(feat2?.parent).toBe(feature?.id);

    // The merge commit is parented to main and carries `data-tw-merge-source`.
    const merges = cells.filter((c) => c.vertex && c.twMergeSource === 'feature');
    expect(merges.length).toBe(1);
    expect(merges[0].parent).toBe(main?.id);

    // Branch order preserved by X coordinate. main is X=0 (or smaller),
    // feature is to the right.
    function xOf(cell: CellInfo | undefined): number {
      if (!cell) return NaN;
      const root = parseHtml(xml);
      const matching = root.querySelectorAll('mxcell').find((c) => c.getAttribute('id') === cell.id);
      const geom = matching?.querySelector('mxgeometry');
      return Number(geom?.getAttribute('x') ?? '0');
    }
    expect(xOf(main)).toBeLessThan(xOf(feature));

    // Edges: init → feat1 (branch creation), feat1 → feat2, init → main2
    // (next-on-main), feat2 → merge (incoming from feature), main2 → merge.
    const edges = cells.filter((c) => c.edge);
    expect(edges.length).toBeGreaterThanOrEqual(4);
  });

  it('03-tag: tagged commit renders the tag in value', () => {
    const { xml, notes } = mermaidToDrawio(read('03-tag.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    expect(notes).toEqual([]);

    const cells = parseCells(xml);
    const release = commitByCommitId(cells, 'release');
    expect(release).toBeDefined();
    expect(release?.twTag).toBe('v1.0');
    // Value contains both the id and the tag annotation.
    expect(release?.value).toBe('release\n[tag: v1.0]');
  });

  it('04-multiple-branches: main + 2 feature branches with merges', () => {
    const { xml, notes } = mermaidToDrawio(read('04-multiple-branches.mmd'));
    expect(Array.isArray(notes)).toBe(true);
    expect(notes).toEqual([]);

    const cells = parseCells(xml);
    const main = swimlaneByBranch(cells, 'main');
    const develop = swimlaneByBranch(cells, 'develop');
    const feature = swimlaneByBranch(cells, 'feature');
    expect(main).toBeDefined();
    expect(develop).toBeDefined();
    expect(feature).toBeDefined();

    // Three swimlanes laid out in branch order: main, develop, feature.
    function xOfSwimlane(b: string): number {
      const root = parseHtml(xml);
      const cell = root
        .querySelectorAll('mxcell')
        .find((c) => c.getAttribute('data-tw-branch') === b);
      const geom = cell?.querySelector('mxgeometry');
      return Number(geom?.getAttribute('x') ?? '0');
    }
    expect(xOfSwimlane('main')).toBeLessThan(xOfSwimlane('develop'));
    expect(xOfSwimlane('develop')).toBeLessThan(xOfSwimlane('feature'));

    // Two merge cells: develop ← feature, and main ← develop.
    const mergeFromFeature = cells.find(
      (c) => c.vertex && c.twMergeSource === 'feature',
    );
    const mergeFromDevelop = cells.find(
      (c) => c.vertex && c.twMergeSource === 'develop',
    );
    expect(mergeFromFeature).toBeDefined();
    expect(mergeFromDevelop).toBeDefined();
    expect(mergeFromFeature?.parent).toBe(develop?.id);
    expect(mergeFromDevelop?.parent).toBe(main?.id);
  });
});
