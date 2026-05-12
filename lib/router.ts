/**
 * `chooseEditor` — editor selector (design §K3, acceptance A16).
 *
 * Routes a Mermaid `DiagramType` to either the draw.io canvas or the
 * code-editor fallback, using the per-test `ConverterRegistry` to
 * determine which graph-like types actually have a converter shipped.
 *
 * Decision rule (design §K3):
 *  - `'canvas'` iff the type is in the graph-like family (T1 rows 1-10)
 *    AND the registry reports the converter as implemented.
 *  - `'code'` for every other case: chart-like types, unknown tokens,
 *    or graph-like types whose converter has not yet shipped.
 */

import type { ConverterRegistry, DiagramType } from './converters/registry';

/**
 * The 10 graph-like rows from §K3 Table T1, flattened to the 16
 * concrete `DiagramType` tokens that route to the canvas. The C4
 * family contributes five tokens; `stateDiagram` / `stateDiagram-v2`
 * are both graph-like (the v1 alias is auto-upgraded internally per
 * §K3, but routing-wise it is graph-like either way).
 */
const GRAPH_LIKE_TYPES: ReadonlySet<DiagramType> = new Set<DiagramType>([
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
]);

export function chooseEditor(
  type: DiagramType,
  registry: ConverterRegistry,
): 'canvas' | 'code' {
  if (GRAPH_LIKE_TYPES.has(type) && registry.implemented.has(type)) {
    return 'canvas';
  }
  return 'code';
}
