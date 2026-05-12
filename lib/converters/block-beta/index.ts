/**
 * block-beta converter folder index (design D17, Phase 17).
 *
 * Exports the registry-shape contract: `SUPPORTED_TYPES` enumerates the
 * Mermaid first-line tokens this folder handles. The registry's
 * directory walk (in `lib/converters/registry.ts`) imports this module
 * and aggregates `SUPPORTED_TYPES` into `DEFAULT_REGISTRY.implemented`;
 * `getConverter` routes by membership.
 */
import type { Converter, DiagramType } from '../registry';
import { mermaidToDrawio } from './m2d';
import { drawioToMermaid } from './d2m';

export const SUPPORTED_TYPES = ['block-beta'] as const satisfies ReadonlyArray<DiagramType>;

export const CONVERTER: Converter = {
  mermaidToDrawio,
  drawioToMermaid,
};
