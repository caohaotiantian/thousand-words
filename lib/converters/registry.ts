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
 * Default registry — aggregates every `lib/converters/<folder>/index.ts`
 * that exports `SUPPORTED_TYPES` and `CONVERTER`. New per-type Phases
 * add a static import below and append the module to `MODULES`; the
 * rest of the aggregation is mechanical.
 *
 * Static imports (not dynamic) so `next build` can analyse the bundle
 * deterministically and tree-shake unused branches. Each module's
 * `SUPPORTED_TYPES` may declare one or more tokens (e.g. flowchart
 * registers both `flowchart` and its alias `graph`; Phase 14's c4
 * folder will register all five C4 variants).
 */
import * as flowchart from './flowchart/index';
import * as sequenceDiagram from './sequenceDiagram/index';
import * as classDiagram from './classDiagram/index';
import * as stateDiagram from './stateDiagram/index';
import * as erDiagram from './erDiagram/index';
import * as c4 from './c4/index';
import * as mindmap from './mindmap/index';
import * as gitGraph from './gitGraph/index';
import * as blockBeta from './block-beta/index';
import * as architectureBeta from './architecture-beta/index';

interface ConverterModule {
  SUPPORTED_TYPES: ReadonlyArray<DiagramType>;
  CONVERTER: Converter;
}

const MODULES: ReadonlyArray<ConverterModule> = [
  flowchart,
  sequenceDiagram,
  classDiagram,
  stateDiagram,
  erDiagram,
  c4,
  mindmap,
  gitGraph,
  blockBeta,
  architectureBeta,
];

function buildDefaultRegistry(): ConverterRegistry {
  const implemented = new Set<DiagramType>();
  const byType = new Map<DiagramType, Converter>();
  for (const mod of MODULES) {
    for (const t of mod.SUPPORTED_TYPES) {
      implemented.add(t);
      byType.set(t, mod.CONVERTER);
    }
  }
  return {
    implemented,
    getConverter: (type: DiagramType): Converter => {
      const c = byType.get(type);
      if (!c) throw new Error(`converter not implemented: ${type}`);
      return c;
    },
  };
}

export const DEFAULT_REGISTRY: ConverterRegistry = buildDefaultRegistry();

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
