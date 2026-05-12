'use client';

import { useState, type ReactElement, type Ref } from 'react';
import { CodeFallback } from './CodeFallback';
import { DrawioFrame, type DrawioFrameHandle } from './DrawioFrame';
import { chooseEditor } from '@/lib/router';
import { DEFAULT_REGISTRY, type ConverterRegistry, type DiagramType } from '@/lib/converters/registry';

/**
 * Editor router (design §K3, acceptance A12, Phase 6 D6/§K2/R1).
 *
 * Dispatches to either:
 *  - the draw.io canvas (real `DrawioFrame` from Phase 6), or
 *  - the `CodeFallback` code editor (chart-like types, unknown types,
 *    graph-like types whose converter has not yet shipped, or the R1
 *    fallback when the draw.io iframe fails to init in 10s).
 *
 * The `registry` prop defaults to `DEFAULT_REGISTRY`; tests inject a
 * fixture registry to vary the implemented set without mutating the
 * runtime singleton.
 *
 * `onDrawioXml` is invoked with the full `<mxfile>` payload every time
 * draw.io reports a save or autosave. Callers persist it however they
 * like. A no-op default is provided so unit tests that don't care about
 * persistence don't need to pass the prop.
 *
 * `diagramType` is typed as `string` (not the strict `DiagramType`
 * union) so callers — and tests — can pass unknown tokens like
 * `'flubdiagram'` without a type assertion at every call site. The
 * routing function still narrows safely because `GRAPH_LIKE_TYPES.has`
 * accepts any value.
 *
 * `drawioFrameRef` is an optional pass-through ref forwarded to the
 * underlying `DrawioFrame`. The Phase 9 page glue uses this to drive
 * `exportSvg(...)` from the "Download SVG" button — Router does not
 * dereference the handle itself. The ref is `undefined` on the
 * CodeFallback branch (no canvas to address).
 */

export interface RouterProps {
  diagramType: string;
  mermaid: string;
  onMermaidChange: (m: string) => void;
  onDrawioXml?: (xml: string) => void;
  registry?: ConverterRegistry;
  drawioFrameRef?: Ref<DrawioFrameHandle>;
}

export function Router({
  diagramType,
  mermaid,
  onMermaidChange,
  onDrawioXml,
  registry = DEFAULT_REGISTRY,
  drawioFrameRef,
}: RouterProps): ReactElement {
  // R1 fallback latch: once the draw.io iframe times out, the user stays in
  // code mode for the lifetime of this Router instance.
  const [drawioTimedOut, setDrawioTimedOut] = useState(false);

  // `chooseEditor` typechecks against `DiagramType`; the routing logic
  // itself is data-driven (Set membership), so an off-union string
  // simply falls through to the `code` branch. The cast is the seam
  // between the loose component prop and the strict router signature.
  const editor = chooseEditor(diagramType as DiagramType, registry);

  if (editor === 'canvas' && !drawioTimedOut) {
    const { xml } = registry.getConverter(diagramType as DiagramType).mermaidToDrawio(mermaid);
    return (
      <DrawioFrame
        ref={drawioFrameRef}
        xml={xml}
        onSave={(saved) => onDrawioXml?.(saved)}
        onTimeout={() => setDrawioTimedOut(true)}
      />
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {drawioTimedOut ? (
        <div role="alert" data-testid="drawio-timeout-banner">
          draw.io editor unavailable; using code editor
        </div>
      ) : null}
      <CodeFallback mermaid={mermaid} onChange={onMermaidChange} diagramType={diagramType} />
    </div>
  );
}
