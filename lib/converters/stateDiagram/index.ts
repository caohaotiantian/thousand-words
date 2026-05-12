/**
 * stateDiagram converter folder index (design D17).
 *
 * Exports the registry-shape contract: `SUPPORTED_TYPES` enumerates the
 * Mermaid first-line tokens this folder handles. Per §K3 v1 → v2
 * auto-upgrade rule, BOTH `stateDiagram` (v1) and `stateDiagram-v2`
 * register to the SAME converter — the converter accepts either
 * first-line token and normalizes internally.
 *
 * The registry's directory walk (in `lib/converters/registry.ts`)
 * imports this module and aggregates `SUPPORTED_TYPES` into
 * `DEFAULT_REGISTRY.implemented`; `getConverter` routes by membership.
 */
import type { Converter, DiagramType } from '../registry';
import { mermaidToDrawio } from './m2d';
import { drawioToMermaid } from './d2m';

export const SUPPORTED_TYPES = [
  'stateDiagram',
  'stateDiagram-v2',
] as const satisfies ReadonlyArray<DiagramType>;

export const CONVERTER: Converter = {
  mermaidToDrawio,
  drawioToMermaid,
};
