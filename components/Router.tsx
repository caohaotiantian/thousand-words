'use client';

import { type ReactElement } from 'react';
import { CodeFallback } from './CodeFallback';
import { chooseEditor } from '@/lib/router';
import { DEFAULT_REGISTRY, type ConverterRegistry, type DiagramType } from '@/lib/converters/registry';

/**
 * Editor router (design §K3, acceptance A12).
 *
 * Dispatches to either:
 *  - the draw.io canvas (placeholder iframe shell in Phase 5; the real
 *    `DrawioFrame` lands in Phase 6), or
 *  - the `CodeFallback` code editor (chart-like types, unknown types, or
 *    graph-like types whose converter has not yet shipped).
 *
 * The `registry` prop defaults to `DEFAULT_REGISTRY`; tests inject a
 * fixture registry to vary the implemented set without mutating the
 * runtime singleton.
 *
 * `diagramType` is typed as `string` (not the strict `DiagramType`
 * union) so callers — and tests — can pass unknown tokens like
 * `'flubdiagram'` without a type assertion at every call site. The
 * routing function still narrows safely because `GRAPH_LIKE_TYPES.has`
 * accepts any value.
 */

export interface RouterProps {
  diagramType: string;
  mermaid: string;
  onMermaidChange: (m: string) => void;
  registry?: ConverterRegistry;
}

export function Router({
  diagramType,
  mermaid,
  onMermaidChange,
  registry = DEFAULT_REGISTRY,
}: RouterProps): ReactElement {
  // `chooseEditor` typechecks against `DiagramType`; the routing logic
  // itself is data-driven (Set membership), so an off-union string
  // simply falls through to the `code` branch. The cast is the seam
  // between the loose component prop and the strict router signature.
  const editor = chooseEditor(diagramType as DiagramType, registry);

  if (editor === 'canvas') {
    const { xml } = registry.getConverter(diagramType as DiagramType).mermaidToDrawio(mermaid);
    // Placeholder iframe shell. Phase 6 replaces this with the real
    // `DrawioFrame` component (which will consume `xml` via postMessage
    // rather than as a `data-` attribute).
    return (
      <iframe
        data-testid="drawio-frame"
        src="https://embed.diagrams.net/?embed=1&proto=json"
        data-xml={xml}
        title="draw.io editor"
      />
    );
  }

  return (
    <CodeFallback mermaid={mermaid} onChange={onMermaidChange} diagramType={diagramType} />
  );
}
