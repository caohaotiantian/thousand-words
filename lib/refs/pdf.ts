/**
 * PDF text extraction via `pdfjs-dist` (design §K5a, acceptance A9).
 *
 * Decision: import from `pdfjs-dist/legacy/build/pdf.mjs`. The legacy build
 * runs under jsdom + Node without spinning up a real Web Worker. pdf.js
 * still uses a "fake worker" loader that dynamic-imports `workerSrc`; we
 * point it at the legacy worker module bundled inside the same package so
 * the import resolves without network or build-step shenanigans.
 *
 * Production runtime: Next 15 bundles this via its server-component boundary
 * (the function is only called from client code in `RefInput`). For browser
 * use, the design wants the worker enabled — that wiring is a Phase-9 page
 * concern (it changes only `workerSrc`, not this function's signature).
 */

import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

// Point at the legacy worker shipped alongside the legacy main build. The
// fake-worker loader inside pdf.js dynamic-imports this URL. Under Node ESM
// (vitest) only `file:` and `data:` schemes resolve, so we use a bare
// package specifier which Node's resolver handles. Under Next's bundler the
// same specifier is replaced at build time with a same-origin asset path.
pdfjs.GlobalWorkerOptions.workerSrc = 'pdfjs-dist/legacy/build/pdf.worker.mjs';

interface PdfTextItem {
  str: string;
}

export async function extractPdfText(buffer: ArrayBuffer): Promise<string> {
  // `data` accepts ArrayBuffer | TypedArray. Wrap as Uint8Array so pdf.js
  // does not retain a reference to the caller's buffer.
  const data = new Uint8Array(buffer);
  const loadingTask = pdfjs.getDocument({
    data,
    useWorkerFetch: false,
    isEvalSupported: false,
    disableFontFace: true,
  });
  const doc = await loadingTask.promise;

  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i += 1) {
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    const items = content.items as PdfTextItem[];
    pages.push(items.map((it) => it.str).join(' '));
  }
  return pages.join('\n');
}
