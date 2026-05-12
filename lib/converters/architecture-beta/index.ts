/**
 * architecture-beta converter folder index (design D17, Phase 18).
 *
 * Exports the registry-shape contract: `SUPPORTED_TYPES` enumerates the
 * Mermaid first-line tokens this folder handles. The registry's
 * directory walk (in `lib/converters/registry.ts`) imports this module
 * and aggregates `SUPPORTED_TYPES` into `DEFAULT_REGISTRY.implemented`;
 * `getConverter` routes by membership.
 *
 * Phase 18 ships the static icon set under `public/icons/` (D15).
 */
import type { Converter, DiagramType } from '../registry';
import { mermaidToDrawio } from './m2d';
import { drawioToMermaid } from './d2m';

export const SUPPORTED_TYPES = ['architecture-beta'] as const satisfies ReadonlyArray<DiagramType>;

export const CONVERTER: Converter = {
  mermaidToDrawio,
  drawioToMermaid,
};
