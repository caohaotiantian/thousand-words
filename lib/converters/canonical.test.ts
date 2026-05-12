/**
 * Acceptance A6 — canonical-form for Mermaid round-trip.
 *
 * `canonicalize(mermaid)` normalizes a Mermaid flowchart text so that
 * round-trip equivalence can be asserted by byte-equality of the
 * canonical forms. Steps (design §A6):
 *
 *  1. Strip leading/trailing whitespace from each line.
 *  2. Drop comment lines (`%%` prefix) and empty lines.
 *  3. Replace every node identifier with a stable id derived from the
 *     alphabetical order of FIRST occurrence (`A, B, C, …`).
 *  4. Sort `classDef` blocks and `subgraph` member ordering where the
 *     Mermaid syntax does not specify order.
 *  5. Return the joined string.
 *
 * Tests below cover one focused case per step plus three integration
 * tests on multi-step inputs.
 */
import { describe, expect, it } from 'vitest';
import { canonicalize } from './canonical';

describe('canonicalize (A6)', () => {
  it('step 1: strips leading/trailing whitespace per line', () => {
    expect(canonicalize('  A --> B  ')).toBe(canonicalize('A --> B'));
  });

  it('step 2: drops %% comment lines and blank lines', () => {
    expect(canonicalize('%% comment\n\nA --> B')).toBe(canonicalize('A --> B'));
  });

  it('step 3: remaps node identifiers to A, B, C by first occurrence', () => {
    // Both pairs of distinct identifiers map to A, B in first-occurrence order.
    expect(canonicalize('node1 --> node2')).toBe(canonicalize('X --> Y'));
  });

  it('step 4: sorts classDef block ordering', () => {
    const a = ['flowchart TD', 'A --> B', 'classDef red fill:#f00', 'classDef blue fill:#00f'].join(
      '\n',
    );
    const b = ['flowchart TD', 'A --> B', 'classDef blue fill:#00f', 'classDef red fill:#f00'].join(
      '\n',
    );
    expect(canonicalize(a)).toBe(canonicalize(b));
  });

  it('step 5: sorts subgraph member ordering', () => {
    const a = ['flowchart TD', 'subgraph S1', 'B', 'A', 'end', 'A --> B'].join('\n');
    const b = ['flowchart TD', 'subgraph S1', 'A', 'B', 'end', 'A --> B'].join('\n');
    expect(canonicalize(a)).toBe(canonicalize(b));
  });

  it('integration: canonicalize is idempotent', () => {
    const input = ['flowchart TD', '%% a comment', '', '  X --> Y  ', 'Y --> Z'].join('\n');
    const once = canonicalize(input);
    expect(canonicalize(once)).toBe(once);
  });

  it('integration: combines step 1+2+3 — whitespace, comment, id-remap', () => {
    const messy = ['  %% header', '', '  node1 --> node2  ', '  node2 --> node3  '].join('\n');
    const clean = ['A --> B', 'B --> C'].join('\n');
    expect(canonicalize(messy)).toBe(canonicalize(clean));
  });

  it('integration: combines step 4+5 — reordered classDef and subgraph members', () => {
    const a = [
      'flowchart TD',
      'subgraph G',
      'B',
      'A',
      'end',
      'A --> B',
      'classDef y fill:#0f0',
      'classDef x fill:#f00',
    ].join('\n');
    const b = [
      'flowchart TD',
      'subgraph G',
      'A',
      'B',
      'end',
      'A --> B',
      'classDef x fill:#f00',
      'classDef y fill:#0f0',
    ].join('\n');
    expect(canonicalize(a)).toBe(canonicalize(b));
  });
});
