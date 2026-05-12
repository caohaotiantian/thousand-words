/**
 * Acceptance A6 — round-trip Mermaid → drawio → Mermaid for the 8
 * classDiagram fixtures. Asserts:
 *
 *   canonicalize(d2m(m2d(M0), 'classDiagram')) === canonicalize(M0)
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
  '01-simple-class.mmd',
  '02-class-with-members.mmd',
  '03-visibility.mmd',
  '04-generics.mmd',
  '05-inheritance.mmd',
  '06-composition.mmd',
  '07-aggregation.mmd',
  '08-interface.mmd',
];

describe('classDiagram round-trip (A6)', () => {
  for (const fx of FIXTURES) {
    it(`round-trips ${fx}`, () => {
      const original = read(fx);
      const { xml } = mermaidToDrawio(original);
      const { text } = drawioToMermaid(xml, 'classDiagram');
      expect(canonicalize(text)).toBe(canonicalize(original));
    });
  }
});
