/**
 * Acceptance A6 — round-trip Mermaid → drawio → Mermaid for the C4
 * family fixtures. Asserts:
 *
 *   canonicalize(d2m(m2d(M0), <variant>)) === canonicalize(M0)
 *
 * Each fixture exercises a different first-line variant token. The
 * variant must round-trip — the variant comment embedded in the drawio
 * XML by m2d is read back by d2m to re-emit the matching token.
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { mermaidToDrawio } from './m2d';
import { drawioToMermaid } from './d2m';
import { canonicalize } from '../canonical';
import type { DiagramType } from '../registry';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIX = join(HERE, '__fixtures__', 'm2d');

function read(name: string): string {
  return readFileSync(join(FIX, name), 'utf-8');
}

const FIXTURES: Array<{ file: string; variant: DiagramType }> = [
  { file: '01-c4context-person-system.mmd', variant: 'C4Context' },
  { file: '02-c4container-with-boundary.mmd', variant: 'C4Container' },
  { file: '03-c4component.mmd', variant: 'C4Component' },
  { file: '04-c4deployment.mmd', variant: 'C4Deployment' },
];

describe('c4 round-trip (A6)', () => {
  for (const { file, variant } of FIXTURES) {
    it(`round-trips ${file} (${variant})`, () => {
      const original = read(file);
      const { xml } = mermaidToDrawio(original);
      const { text } = drawioToMermaid(xml, variant);
      // The re-emitted Mermaid must declare the same variant first-line
      // token as the source.
      const firstLine = text.split(/\r?\n/).find((l) => l.trim().length > 0);
      expect(firstLine).toBe(variant);
      expect(canonicalize(text)).toBe(canonicalize(original));
    });
  }
});
