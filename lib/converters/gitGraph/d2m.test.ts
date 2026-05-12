/**
 * Acceptance A6 — round-trip Mermaid → drawio → Mermaid for the
 * gitGraph fixtures.
 *
 *   canonicalize(d2m(m2d(M0), 'gitGraph')) === canonicalize(M0)
 *
 * The canonical form (see `lib/converters/canonical.ts` gitGraph
 * branch) trims whitespace, drops blanks/comments, normalises
 * `commit` → `commit id: "..."` where applicable, and preserves the
 * source's interleaved `commit`/`branch`/`checkout`/`merge` sequence
 * verbatim (gitGraph order is time-ordered and semantically meaningful).
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { mermaidToDrawio } from './m2d';
import { drawioToMermaid } from './d2m';
import { canonicalize } from '../canonical';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIX = join(HERE, '__fixtures__', 'm2d');

function read(name: string): string {
  return readFileSync(join(FIX, name), 'utf-8');
}

const FIXTURES = [
  '01-simple-commits.mmd',
  '02-branch-and-merge.mmd',
  '03-tag.mmd',
  '04-multiple-branches.mmd',
];

describe('gitGraph round-trip (A6)', () => {
  for (const file of FIXTURES) {
    it(`round-trips ${file}`, () => {
      const original = read(file);
      const { xml } = mermaidToDrawio(original);
      const { text } = drawioToMermaid(xml, 'gitGraph');
      // Re-emitted Mermaid must declare `gitGraph` as the first
      // non-blank line.
      const firstLine = text.split(/\r?\n/).find((l) => l.trim().length > 0);
      expect(firstLine).toBe('gitGraph');
      expect(canonicalize(text)).toBe(canonicalize(original));
    });
  }
});
