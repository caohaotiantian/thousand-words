// PDF text extraction via `pdfjs-dist` (design §K5a, acceptance A9).
// Worker asset committed at `public/pdf-worker/pdf.worker.min.mjs` per T4.3
// and CSP `worker-src 'self' blob:` in D16. Under vitest/Node the worker is
// auto-disabled by pdf.js's environment check and the URL is never fetched;
// in browsers it loads from the same origin.

import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';

const isNodeRuntime =
  typeof process !== 'undefined' && Boolean(process.versions?.node);

pdfjs.GlobalWorkerOptions.workerSrc = isNodeRuntime
  ? 'pdfjs-dist/legacy/build/pdf.worker.mjs'
  : '/pdf-worker/pdf.worker.min.mjs';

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
