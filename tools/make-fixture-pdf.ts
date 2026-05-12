/**
 * One-shot fixture generator: writes a minimal PDF containing the literal
 * text `THOUSAND_WORDS_FIXTURE_MARKER` to `tests/fixtures/sample.pdf`.
 *
 * The PDF is hand-assembled — no runtime dep on a PDF library — so that the
 * `pdfjs-dist`-based extractor (lib/refs/pdf.ts) can prove it parses the
 * literal text. Run via `npx tsx tools/make-fixture-pdf.ts`.
 *
 * Anchors: design §K5a, §A9.
 */

import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MARKER = 'THOUSAND_WORDS_FIXTURE_MARKER';

function buildMinimalPdf(text: string): Buffer {
  // Object 4 is the content stream rendering Helvetica 24pt at (72, 720).
  const contentStream = `BT\n/F1 24 Tf\n72 720 Td\n(${text}) Tj\nET\n`;
  const contentBytes = Buffer.from(contentStream, 'binary');

  const objects: string[] = [];
  objects.push('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects.push('2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n');
  objects.push(
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ' +
      '/Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>\nendobj\n',
  );
  objects.push(
    `4 0 obj\n<< /Length ${contentBytes.length} >>\nstream\n${contentStream}endstream\nendobj\n`,
  );
  objects.push(
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n',
  );

  const header = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const headerBytes = Buffer.from(header, 'binary');

  // Build the body and capture object byte offsets for the xref table.
  const offsets: number[] = [];
  let cursor = headerBytes.length;
  const bodyChunks: Buffer[] = [];
  for (const obj of objects) {
    offsets.push(cursor);
    const buf = Buffer.from(obj, 'binary');
    bodyChunks.push(buf);
    cursor += buf.length;
  }
  const body = Buffer.concat(bodyChunks);
  const xrefStart = headerBytes.length + body.length;

  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) {
    xref += `${String(off).padStart(10, '0')} 00000 n \n`;
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;

  return Buffer.concat([headerBytes, body, Buffer.from(xref + trailer, 'binary')]);
}

function main(): void {
  const here = dirname(fileURLToPath(import.meta.url));
  const out = resolve(here, '..', 'tests', 'fixtures', 'sample.pdf');
  mkdirSync(dirname(out), { recursive: true });
  const pdf = buildMinimalPdf(MARKER);
  writeFileSync(out, pdf);
  // eslint-disable-next-line no-console
  console.log(`wrote ${out} (${pdf.length} bytes)`);
}

main();
