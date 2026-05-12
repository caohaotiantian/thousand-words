/**
 * Acceptance A6 — round-trip Mermaid → drawio → Mermaid for the 6
 * erDiagram fixtures. Asserts:
 *
 *   canonicalize(d2m(m2d(M0), 'erDiagram')) === canonicalize(M0)
 *
 * Fixtures are shared with the m2d test suite under `__fixtures__/m2d/`.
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
  '01-simple-relationship.mmd',
  '02-with-attributes.mmd',
  '03-pk-fk-keys.mmd',
  '04-cardinality-many.mmd',
  '05-cardinality-zero.mmd',
  '06-identifying-vs-non-identifying.mmd',
];

describe('erDiagram round-trip (A6)', () => {
  for (const fx of FIXTURES) {
    it(`round-trips ${fx}`, () => {
      const original = read(fx);
      const { xml } = mermaidToDrawio(original);
      const { text } = drawioToMermaid(xml, 'erDiagram');
      expect(canonicalize(text)).toBe(canonicalize(original));
    });
  }
});
