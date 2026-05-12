/**
 * Acceptance A6 — round-trip Mermaid → drawio → Mermaid for the
 * mindmap fixtures.
 *
 *   canonicalize(d2m(m2d(M0), 'mindmap')) === canonicalize(M0)
 *
 * The canonical form (see `lib/converters/canonical.ts` mindmap
 * branch) normalises indentation to 2 spaces per level, sorts
 * siblings alphabetically by label, and preserves shape decorations.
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
  '01-simple-root-children.mmd',
  '02-nested.mmd',
  '03-shapes.mmd',
  '04-multi-line-text.mmd',
];

describe('mindmap round-trip (A6)', () => {
  for (const file of FIXTURES) {
    it(`round-trips ${file}`, () => {
      const original = read(file);
      const { xml } = mermaidToDrawio(original);
      const { text } = drawioToMermaid(xml, 'mindmap');
      // The re-emitted Mermaid must declare `mindmap` as the
      // first non-blank line.
      const firstLine = text.split(/\r?\n/).find((l) => l.trim().length > 0);
      expect(firstLine).toBe('mindmap');
      expect(canonicalize(text)).toBe(canonicalize(original));
    });
  }
});
