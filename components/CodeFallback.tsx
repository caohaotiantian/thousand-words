'use client';

import { useEffect, useId, useRef, useState, type ReactElement } from 'react';
import mermaid from 'mermaid';

/**
 * Chart-like / unknown / pending-converter fallback editor (design D9,
 * acceptance A12 code-editor-path rows).
 *
 * Two surfaces side-by-side:
 *  - `<textarea data-testid='mermaid-code'>` bound to `mermaid` / `onChange`.
 *  - `<div data-testid='mermaid-preview'>` rendering the Mermaid via the
 *    `mermaid` npm package after a 250ms debounce. Render is best-effort;
 *    on error the preview shows a short error message and does not crash
 *    the component.
 *
 * Mermaid is initialized once per module load with `startOnLoad: false`
 * — we drive `mermaid.render` explicitly so we can show our own error UI
 * instead of letting mermaid mutate the DOM on its own schedule.
 */

const PREVIEW_DEBOUNCE_MS = 250;

let mermaidInitialized = false;
function initMermaidOnce(): void {
  if (mermaidInitialized) return;
  mermaid.initialize({ startOnLoad: false });
  mermaidInitialized = true;
}

export interface CodeFallbackProps {
  mermaid: string;
  onChange: (m: string) => void;
  /** Mermaid first-line token. Used only to compose a stable render id. */
  diagramType: string;
}

export function CodeFallback({
  mermaid: mermaidText,
  onChange,
  diagramType,
}: CodeFallbackProps): ReactElement {
  const codeId = useId();
  const renderSeqRef = useRef(0);
  const [previewSvg, setPreviewSvg] = useState<string>('');
  const [renderError, setRenderError] = useState<string>('');

  useEffect(() => {
    initMermaidOnce();
  }, []);

  useEffect(() => {
    const handle = setTimeout(() => {
      const seq = ++renderSeqRef.current;
      const renderId = `tw-mermaid-${diagramType}-${seq}`;
      void (async () => {
        try {
          const { svg } = await mermaid.render(renderId, mermaidText);
          // If a newer render has been kicked off, drop this result.
          if (seq !== renderSeqRef.current) return;
          setPreviewSvg(svg);
          setRenderError('');
        } catch (err) {
          if (seq !== renderSeqRef.current) return;
          setPreviewSvg('');
          setRenderError(err instanceof Error ? err.message : String(err));
        }
      })();
    }, PREVIEW_DEBOUNCE_MS);

    return () => {
      clearTimeout(handle);
    };
  }, [mermaidText, diagramType]);

  return (
    <div data-testid="code-fallback" className="flex flex-row gap-3 p-4">
      <label htmlFor={codeId} className="flex flex-1 flex-col gap-1">
        <span>Mermaid source</span>
        <textarea
          id={codeId}
          data-testid="mermaid-code"
          value={mermaidText}
          onChange={(e) => onChange(e.target.value)}
          rows={20}
          className="font-mono text-sm"
        />
      </label>

      <div className="flex flex-1 flex-col gap-1">
        <span>Preview</span>
        {renderError === '' ? (
          <div
            data-testid="mermaid-preview"
            // The SVG returned by mermaid.render is a trusted string from
            // a same-origin npm package; rendering it as innerHTML is the
            // documented use of the API.
            dangerouslySetInnerHTML={{ __html: previewSvg }}
          />
        ) : (
          <div data-testid="mermaid-preview" role="alert">
            Mermaid preview failed: {renderError}
          </div>
        )}
      </div>
    </div>
  );
}
