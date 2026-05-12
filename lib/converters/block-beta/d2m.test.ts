/**
 * Acceptance A6 — round-trip Mermaid → drawio → Mermaid for the
 * block-beta fixtures.
 *
 *   canonicalize(d2m(m2d(M0), 'block-beta')) === canonicalize(M0)
 *
 * The canonical form (see `lib/converters/canonical.ts` block-beta
 * branch) trims whitespace, drops blanks/comments, preserves the
 * `columns N` directive, preserves block declarations in source order
 * within each row, and preserves arrow lines in source order. Block
 * identifiers in block-beta carry only labelling semantics (no graph
 * structure beyond what arrows declare), so the canonical form remaps
 * them via the standard A,B,C first-occurrence rename.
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
  '01-columns-row.mmd',
  '02-nested-block.mmd',
  '03-spans.mmd',
  '04-arrows.mmd',
];

describe('block-beta round-trip (A6)', () => {
  for (const file of FIXTURES) {
    it(`round-trips ${file}`, () => {
      const original = read(file);
      const { xml } = mermaidToDrawio(original);
      const { text } = drawioToMermaid(xml, 'block-beta');
      // Re-emitted Mermaid must declare `block-beta` as the first
      // non-blank line.
      const firstLine = text.split(/\r?\n/).find((l) => l.trim().length > 0);
      expect(firstLine).toBe('block-beta');
      expect(canonicalize(text)).toBe(canonicalize(original));
    });
  }
});
