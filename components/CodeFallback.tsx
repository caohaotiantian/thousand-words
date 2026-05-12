'use client';

import { useEffect, useId, useRef, useState, type ReactElement } from 'react';
import mermaid from 'mermaid';

// Chart-like / unknown / pending-converter fallback (D9, A12).
// SVG injection uses DOMParser + replaceChildren — `dangerouslySetInnerHTML`
// is forbidden by design R3. mermaid is initialized with
// `securityLevel: 'strict'` so labels containing HTML are escaped, and the
// rendered output is parsed as image/svg+xml so any inline `<script>` in
// the parsed tree is inert (image/svg+xml parsing creates non-executable
// nodes).

const PREVIEW_DEBOUNCE_MS = 250;

let mermaidInitialized = false;
function initMermaidOnce(): void {
  if (mermaidInitialized) return;
  mermaid.initialize({ startOnLoad: false, securityLevel: 'strict' });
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
  const previewHostRef = useRef<HTMLDivElement | null>(null);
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

  useEffect(() => {
    const host = previewHostRef.current;
    if (!host) return;
    if (renderError !== '' || previewSvg === '') {
      host.replaceChildren();
      return;
    }
    const doc = new DOMParser().parseFromString(previewSvg, 'image/svg+xml');
    const svgEl = doc.documentElement;
    host.replaceChildren(svgEl);
  }, [previewSvg, renderError]);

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
          <div data-testid="mermaid-preview" ref={previewHostRef} />
        ) : (
          <div data-testid="mermaid-preview" role="alert">
            Mermaid preview failed: {renderError}
          </div>
        )}
      </div>
    </div>
  );
}
