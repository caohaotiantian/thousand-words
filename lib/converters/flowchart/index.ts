/**
 * Flowchart converter folder index (design D17).
 *
 * Exports the registry-shape contract: `SUPPORTED_TYPES` enumerates the
 * Mermaid first-line tokens this folder handles (T1 row 1: `flowchart`
 * and its `graph` alias), and `CONVERTER` bundles the m2d/d2m
 * functions.
 *
 * The registry's directory walk (in `lib/converters/registry.ts`)
 * imports this module and aggregates `SUPPORTED_TYPES` into
 * `DEFAULT_REGISTRY.implemented`; `getConverter` routes by membership.
 */
import type { Converter, DiagramType } from '../registry';
import { mermaidToDrawio } from './m2d';
import { drawioToMermaid } from './d2m';

export const SUPPORTED_TYPES = ['flowchart', 'graph'] as const satisfies ReadonlyArray<DiagramType>;

export const CONVERTER: Converter = {
  mermaidToDrawio,
  drawioToMermaid,
};
