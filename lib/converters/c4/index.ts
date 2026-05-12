/**
 * C4 family converter folder index (design D17, §K3 Table T1, Phase 14).
 *
 * Phase 14 ships ONE folder that handles all five C4 first-line tokens
 * (`C4Context`, `C4Container`, `C4Component`, `C4Dynamic`,
 * `C4Deployment`) per the implementation document's Phase 14 row. The
 * registry's directory walk imports this module and aggregates
 * `SUPPORTED_TYPES` into `DEFAULT_REGISTRY.implemented`; `getConverter`
 * routes by token membership.
 *
 * The variant first-line token is preserved across the round-trip via
 * an XML comment embedded by m2d (`<!-- tw:c4-variant=<variant> -->`)
 * and parsed back by d2m.
 */
import type { Converter, DiagramType } from '../registry';
import { mermaidToDrawio } from './m2d';
import { drawioToMermaid } from './d2m';

export const SUPPORTED_TYPES = [
  'C4Context',
  'C4Container',
  'C4Component',
  'C4Dynamic',
  'C4Deployment',
] as const satisfies ReadonlyArray<DiagramType>;

export const CONVERTER: Converter = {
  mermaidToDrawio,
  drawioToMermaid,
};
