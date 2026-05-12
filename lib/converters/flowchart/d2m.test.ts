/**
 * Acceptance A6 — round-trip Mermaid → drawio → Mermaid for the 12
 * flowchart fixtures. Asserts:
 *
 *   canonicalize(d2m(m2d(M0))) === canonicalize(M0)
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
  '02-labelled-edge.mmd',
  '03-dotted-edge.mmd',
  '04-thick-edge.mmd',
  '05-subgraph.mmd',
  '06-shape-square.mmd',
  '07-shape-round.mmd',
  '08-shape-diamond.mmd',
  '09-shape-circle.mmd',
  '10-shape-parallelogram.mmd',
  '11-multi-edge.mmd',
  '12-direction-lr.mmd',
  // ── round-2 additions ───────────────────────────────────────────────
  '13-shape-asymmetric.mmd',
  '14-shape-hexagon.mmd',
  '15-shape-cylinder.mmd',
  '16-no-arrow.mmd',
  '17-thick-labelled.mmd',
  '18-direction-bt.mmd',
  '19-direction-rl.mmd',
  '20-classdef.mmd',
  '21-multiline-br.mmd',
  '22-pipe-edge-label.mmd',
  '23-comment-lines.mmd',
];

describe('flowchart round-trip (A6)', () => {
  for (const fx of FIXTURES) {
    it(`round-trips ${fx}`, () => {
      const original = read(fx);
      const { xml } = mermaidToDrawio(original);
      const { text } = drawioToMermaid(xml, 'flowchart');
      expect(canonicalize(text)).toBe(canonicalize(original));
    });
  }
});
