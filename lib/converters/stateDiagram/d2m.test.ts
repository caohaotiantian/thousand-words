/**
 * Acceptance A6 — round-trip Mermaid → drawio → Mermaid for the 6
 * stateDiagram fixtures. Asserts:
 *
 *   canonicalize(d2m(m2d(M0), 'stateDiagram-v2')) === canonicalize(M0)
 *
 * The v1 fixture (06) round-trips against the v2-normalized form (the
 * canonicalizer normalizes v1 → v2 per §K3 auto-upgrade rule).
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
  '01-simple-transition.mmd',
  '02-labelled-transition.mmd',
  '03-composite-state.mmd',
  '04-choice-node.mmd',
  '05-fork-join.mmd',
  '06-v1-syntax.mmd',
];

describe('stateDiagram round-trip (A6)', () => {
  for (const fx of FIXTURES) {
    it(`round-trips ${fx}`, () => {
      const original = read(fx);
      const { xml } = mermaidToDrawio(original);
      const { text } = drawioToMermaid(xml, 'stateDiagram-v2');
      expect(canonicalize(text)).toBe(canonicalize(original));
    });
  }
});
