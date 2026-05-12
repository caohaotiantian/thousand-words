/**
 * Acceptance A14 — converter registry.
 *
 * Two assertions:
 *  (1) `isConverterImplemented` returns true when a type is in the
 *      registry's `implemented` set, false otherwise. Phase 5 ships no
 *      per-type converter so the default registry is empty.
 *  (2) `DEFAULT_REGISTRY.implemented` exactly equals the union of
 *      `SUPPORTED_TYPES` exported from every subfolder of
 *      `lib/converters/` (excluding the registry module itself and
 *      `canonical.ts`). Phase 5 has no per-type folder yet, so the
 *      expected union is the empty set. The directory walk is
 *      implemented here in the test so a per-type Phase only needs to
 *      drop a `<folder>/index.ts` exporting `SUPPORTED_TYPES` to
 *      participate.
 */
import { readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_REGISTRY,
  isConverterImplemented,
  type DiagramType,
} from './registry';

const CONVERTERS_DIR = dirname(fileURLToPath(import.meta.url));

/**
 * Walk subfolders of `lib/converters/` and accumulate `SUPPORTED_TYPES`
 * from every `index.ts` they expose. Folder names are not consulted —
 * the export is the source of truth (so e.g. `c4/` can register all
 * five C4 tokens).
 */
async function discoverSupportedTypes(): Promise<Set<DiagramType>> {
  const expected = new Set<DiagramType>();
  const entries = readdirSync(CONVERTERS_DIR);
  for (const entry of entries) {
    const abs = join(CONVERTERS_DIR, entry);
    if (!statSync(abs).isDirectory()) continue;
    const indexPath = join(abs, 'index.ts');
    if (!existsSync(indexPath)) continue;
    // Vite/Vitest resolves bare relative paths from the test file location.
    const mod = (await import(`./${entry}/index.ts`)) as {
      SUPPORTED_TYPES?: ReadonlyArray<DiagramType>;
    };
    for (const t of mod.SUPPORTED_TYPES ?? []) {
      expected.add(t);
    }
  }
  return expected;
}

describe('converter registry', () => {
  it('isConverterImplemented reflects the registry implemented set', () => {
    // Phase 7 ships `flowchart` (+ `graph` alias) in the default registry.
    expect(isConverterImplemented('flowchart')).toBe(true);
    expect(isConverterImplemented('graph')).toBe(true);
    // Phase 17 ships `block-beta`; Phase 18 ships `architecture-beta`
    // (the final graph-like converter — every graph-like row of T1 is
    // now shipped). Use a synthetic non-implemented token to keep the
    // false-case assertion shape stable.
    expect(isConverterImplemented('mindmap')).toBe(true);
    expect(isConverterImplemented('gitGraph')).toBe(true);
    expect(isConverterImplemented('block-beta')).toBe(true);
    expect(isConverterImplemented('architecture-beta')).toBe(true);
    expect(isConverterImplemented('flubdiagram' as DiagramType)).toBe(false);

    // Inject a fixture registry to verify the parameter override path.
    const reg = {
      implemented: new Set<DiagramType>(['flubdiagram' as DiagramType]),
      getConverter: () => {
        throw new Error('not used in this assertion');
      },
    };
    expect(isConverterImplemented('flubdiagram' as DiagramType, reg)).toBe(true);
    expect(isConverterImplemented('flowchart', reg)).toBe(false);
  });

  it('DEFAULT_REGISTRY.implemented equals the union of SUPPORTED_TYPES across subfolders', async () => {
    const expected = await discoverSupportedTypes();
    // Phase 7: `flowchart/` registers both `flowchart` and `graph`.
    // Phase 10: `sequenceDiagram/` registers `sequenceDiagram`.
    // Phase 11: `classDiagram/` registers `classDiagram`.
    // Phase 12: `stateDiagram/` registers both `stateDiagram` and
    //           `stateDiagram-v2` (§K3 v1 → v2 auto-upgrade).
    // Phase 13: `erDiagram/` registers `erDiagram`.
    // Phase 14: `c4/` registers all five C4 variants in one folder.
    // Phase 15: `mindmap/` registers `mindmap`.
    // Phase 16: `gitGraph/` registers `gitGraph`.
    // Phase 17: `block-beta/` registers `block-beta`.
    // Phase 18: `architecture-beta/` registers `architecture-beta`
    //           (the final graph-like converter).
    expect(expected).toEqual(
      new Set<DiagramType>([
        'flowchart',
        'graph',
        'sequenceDiagram',
        'classDiagram',
        'stateDiagram',
        'stateDiagram-v2',
        'erDiagram',
        'C4Context',
        'C4Container',
        'C4Component',
        'C4Dynamic',
        'C4Deployment',
        'mindmap',
        'gitGraph',
        'block-beta',
        'architecture-beta',
      ]),
    );
    expect(DEFAULT_REGISTRY.implemented).toEqual(expected);
  });
});
