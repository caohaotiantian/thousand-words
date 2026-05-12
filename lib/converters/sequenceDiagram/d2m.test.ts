/**
 * Acceptance A6 — round-trip Mermaid → drawio → Mermaid for the 8
 * sequenceDiagram fixtures. Asserts:
 *
 *   canonicalize(d2m(m2d(M0), 'sequenceDiagram')) === canonicalize(M0)
 *
 * Fixtures are shared with the m2d test suite under `__fixtures__/m2d/`
 * (they are the same input — the assertion is symmetric).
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
  '01-simple.mmd',
  '02-actor.mmd',
  '03-async.mmd',
  '04-self-message.mmd',
  '05-note.mmd',
  '06-loop.mmd',
  '07-alt.mmd',
  '08-opt.mmd',
];

describe('sequenceDiagram round-trip (A6)', () => {
  for (const fx of FIXTURES) {
    it(`round-trips ${fx}`, () => {
      const original = read(fx);
      const { xml } = mermaidToDrawio(original);
      const { text } = drawioToMermaid(xml, 'sequenceDiagram');
      expect(canonicalize(text)).toBe(canonicalize(original));
    });
  }
});
