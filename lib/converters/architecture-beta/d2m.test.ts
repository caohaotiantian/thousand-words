/**
 * Acceptance A6 — round-trip Mermaid → drawio → Mermaid for the
 * architecture-beta fixtures.
 *
 *   canonicalize(d2m(m2d(M0), 'architecture-beta')) === canonicalize(M0)
 *
 * The canonical form (see `lib/converters/canonical.ts` architecture-beta
 * branch) trims whitespace, drops blanks/comments, sorts service/group
 * declarations within a level by id (declarations are unordered),
 * preserves connection order (directional facts), and applies the
 * standard A,B,C first-occurrence rename to user ids.
 *
 * Includes the unknown-icon fallback fixture — the user's chosen icon
 * name MUST survive the round-trip (preserved via `data-tw-icon`).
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
  '01-simple-service.mmd',
  '02-group.mmd',
  '03-arrow-connection.mmd',
  '04-unknown-icon.mmd',
];

describe('architecture-beta round-trip (A6)', () => {
  for (const file of FIXTURES) {
    it(`round-trips ${file}`, () => {
      const original = read(file);
      const { xml } = mermaidToDrawio(original);
      const { text } = drawioToMermaid(xml, 'architecture-beta');
      // Re-emitted Mermaid must declare `architecture-beta` as the
      // first non-blank line.
      const firstLine = text.split(/\r?\n/).find((l) => l.trim().length > 0);
      expect(firstLine).toBe('architecture-beta');
      expect(canonicalize(text)).toBe(canonicalize(original));
    });
  }
});
