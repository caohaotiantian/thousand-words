/**
 * Acceptance A16 — `chooseEditor` routing function.
 *
 * Four cases:
 *  - graph-like + implemented → `'canvas'`.
 *  - graph-like + not implemented (registry says so) → `'code'`.
 *  - chart-like → `'code'` (regardless of `implemented` content).
 *  - unknown / off-union token → `'code'` (cast for test purposes).
 */
import { describe, expect, it } from 'vitest';
import { chooseEditor } from './router';
import type { ConverterRegistry, DiagramType, Converter } from './converters/registry';

const STUB_CONVERTER: Converter = {
  mermaidToDrawio: () => ({ xml: '', notes: [] }),
  drawioToMermaid: () => ({ text: '', notes: [] }),
};

function makeRegistry(implemented: Iterable<DiagramType>): ConverterRegistry {
  return {
    implemented: new Set<DiagramType>(implemented),
    getConverter: () => STUB_CONVERTER,
  };
}

describe('chooseEditor (A16)', () => {
  it('returns canvas when type is graph-like and converter is implemented', () => {
    const reg = makeRegistry(['flowchart']);
    expect(chooseEditor('flowchart', reg)).toBe('canvas');
  });

  it('returns code when type is graph-like but converter is not implemented', () => {
    const reg = makeRegistry(['flowchart']);
    // `mindmap` is graph-like but not in the implemented set.
    expect(chooseEditor('mindmap', reg)).toBe('code');
  });

  it('returns code for chart-like types', () => {
    const reg = makeRegistry(['flowchart']);
    expect(chooseEditor('pie', reg)).toBe('code');
  });

  it('returns code for unknown tokens', () => {
    const reg = makeRegistry(['flowchart']);
    expect(chooseEditor('flubdiagram' as DiagramType, reg)).toBe('code');
  });
});
