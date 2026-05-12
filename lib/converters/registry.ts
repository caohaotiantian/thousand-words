/**
 * Converter registry (design D17, §K3 Table T1).
 *
 * Single source of truth for:
 *  - `DiagramType` — the discriminated union of all Mermaid first-line
 *    tokens listed in K3 Table T1 (21 rows; after expanding the alias
 *    rows `flowchart`/`graph`, `stateDiagram`/`stateDiagram-v2`,
 *    `sankey`/`sankey-beta`, and the five C4 variants, this yields 28
 *    tokens: 16 graph-like + 12 chart-like).
 *  - `Converter` — the converter interface every per-type folder must
 *    satisfy.
 *  - `ConverterRegistry` — the registry shape consumed by the router
 *    and by `app/page.tsx` mount logic. The `getConverter` member is
 *    on the interface so tests can inject a fixture registry that
 *    stubs both `implemented` and the resolver in one object.
 *  - `DEFAULT_REGISTRY` — the runtime singleton. Phase 5 ships it
 *    empty (no per-type converter has landed yet). Phase 7 will
 *    rewrite the export to walk `lib/converters/*` and aggregate each
 *    folder's `SUPPORTED_TYPES` / `CONVERTER`.
 */

/**
 * The full union of Mermaid type tokens from §K3 Table T1.
 *
 * Ordering inside this array is purely declarative: graph-like tokens
 * first (16 tokens, from T1 rows 1-10 expanded across aliases and C4
 * variants), then chart-like tokens (12 tokens, from T1 rows 11-21).
 * The literal union derived via `typeof DIAGRAM_TYPES[number]` keeps
 * the type and the runtime list in lockstep without duplication.
 */
export const DIAGRAM_TYPES = [
  // Graph-like (T1 rows 1-10, expanded).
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
  // Chart-like (T1 rows 11-21, expanded).
  'pie',
  'sankey-beta',
  'sankey',
  'xychart-beta',
  'quadrantChart',
  'gantt',
  'journey',
  'timeline',
  'radar',
  'packet-beta',
  'requirementDiagram',
  'kanban',
] as const;

export type DiagramType = (typeof DIAGRAM_TYPES)[number];

export interface ConversionResult {
  xml: string;
  notes: string[];
}

export interface ReverseConversionResult {
  text: string;
  notes: string[];
}

export interface Converter {
  mermaidToDrawio: (text: string) => ConversionResult;
  drawioToMermaid: (xml: string, type: DiagramType) => ReverseConversionResult;
}

export interface ConverterRegistry {
  implemented: Set<DiagramType>;
  getConverter(type: DiagramType): Converter;
}

/**
 * Default registry — empty in Phase 5. Phase 7+ rewrites this to import
 * every `lib/converters/<folder>/index.ts` and build the aggregate.
 */
export const DEFAULT_REGISTRY: ConverterRegistry = {
  implemented: new Set<DiagramType>(),
  getConverter: (type: DiagramType): Converter => {
    throw new Error(`converter not implemented: ${type}`);
  },
};

/**
 * Check whether `type` has a registered converter in `reg` (or the
 * default registry when omitted). Used by `chooseEditor` to decide
 * between the canvas and code-editor paths.
 */
export function isConverterImplemented(
  type: DiagramType,
  reg: ConverterRegistry = DEFAULT_REGISTRY,
): boolean {
  return reg.implemented.has(type);
}
