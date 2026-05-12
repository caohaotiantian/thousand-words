/**
 * Export helpers (design D8).
 *
 * Two artefacts can be downloaded:
 *  - **SVG** (`downloadSvg`) — for graph-like types when the draw.io
 *    iframe is healthy, ask the iframe to export `xmlsvg` (round-trips
 *    through `DrawioFrameHandle.exportSvg`). For chart-like types AND
 *    for graph-like types in the R1 fallback (code mode), render the
 *    current Mermaid text via the `mermaid` npm package.
 *  - **Mermaid** (`downloadMermaid`) — for graph-like types in canvas
 *    mode, run the D7 converter on the latest draw.io XML. For
 *    chart-like / R1-fallback, the current Mermaid text is already
 *    authoritative.
 *
 * Filename glue lives in `app/page.tsx` (Phase 9); `triggerDownload`
 * below is the small DOM-level helper that creates a Blob + clicks a
 * hidden `<a>`. It is not exercised by unit tests (jsdom does not
 * actually save files) but is exported for the page glue.
 */

import mermaid from 'mermaid';
import type { DrawioFrameHandle } from '@/components/DrawioFrame';
import {
  DEFAULT_REGISTRY,
  type ConverterRegistry,
  type DiagramType,
} from '@/lib/converters/registry';

export type EditorMode = 'canvas' | 'code';

export interface ExportState {
  editorMode: EditorMode;
  /** Mermaid first-line token. Strict `DiagramType` not required at the seam. */
  diagramType: string;
  mermaid: string;
  drawioXml: string;
  drawioFrameRef: { current: DrawioFrameHandle | null };
}

/** Stable render id passed to `mermaid.render`. The test asserts this literal. */
const MERMAID_RENDER_ID = 'tw-export';

/**
 * Decode a `data:image/svg+xml;base64,<…>` URL to raw SVG bytes.
 * Falls back to returning the URL itself if the format is unexpected —
 * defensive only at the iframe boundary (untrusted).
 */
function decodeSvgDataUrl(dataUrl: string): string {
  const prefix = 'data:image/svg+xml;base64,';
  if (!dataUrl.startsWith(prefix)) return dataUrl;
  const b64 = dataUrl.slice(prefix.length);
  // `atob` is available in jsdom and modern browsers.
  return atob(b64);
}

/**
 * D8 SVG dispatch.
 *
 * - `editorMode === 'canvas'` → `DrawioFrameHandle.exportSvg(drawioXml)`.
 * - `editorMode === 'code'`   → `mermaid.render('tw-export', mermaid)`.
 *
 * The decision is purely on `editorMode`; the `diagramType` does not
 * influence routing here. The Router (components/Router.tsx) is
 * responsible for putting the app into `code` mode when the iframe
 * times out (R1 fallback) — at that point both chart-like and
 * graph-like-in-fallback flow through the mermaid path.
 */
export async function downloadSvg(state: ExportState): Promise<string> {
  if (state.editorMode === 'canvas') {
    const handle = state.drawioFrameRef.current;
    if (handle === null) {
      throw new Error('downloadSvg: drawio frame ref is not attached');
    }
    const dataUrl = await handle.exportSvg(state.drawioXml);
    return decodeSvgDataUrl(dataUrl);
  }
  const { svg } = await mermaid.render(MERMAID_RENDER_ID, state.mermaid);
  return svg;
}

/**
 * D8 Mermaid dispatch.
 *
 * - `editorMode === 'canvas'` → run the registry's `drawioToMermaid`
 *   converter on the current draw.io XML.
 * - `editorMode === 'code'`   → return the current Mermaid text
 *   verbatim (already authoritative).
 */
export function downloadMermaid(
  state: ExportState,
  registry: ConverterRegistry = DEFAULT_REGISTRY,
): string {
  if (state.editorMode === 'canvas') {
    const converter = registry.getConverter(state.diagramType as DiagramType);
    const { text } = converter.drawioToMermaid(
      state.drawioXml,
      state.diagramType as DiagramType,
    );
    return text;
  }
  return state.mermaid;
}

/**
 * Tiny DOM helper — creates a Blob, an object URL, clicks a hidden
 * anchor to trigger a download. Not unit-tested (jsdom does not save
 * files); exported for the Phase 9 page glue.
 */
export function triggerDownload(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
