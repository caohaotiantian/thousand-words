/**
 * RefInput component (design D2, §K5a/§K5b/§K6, Phase-4 task T4.6).
 *
 * Invariant: the panel produces a `Ref[]` whose shape and content match
 * design §K6's schema for each input variety:
 *  - paste → `{kind: 'paste', name: 'paste-1', text}`.
 *  - file (.md/.txt) → `{kind: 'file', name, text}`.
 *  - file (.pdf) → `{kind: 'file', name, text}` with `text` from
 *    `extractPdfText` (spied).
 *  - URL → `{kind: 'url', name: <url>, text: <body>}` (per K5b "Ref.name
 *    stores the original URL string"); body comes from POST /api/fetch-url.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, screen, waitFor } from '@testing-library/react';
import type { Ref } from '@/lib/store';

// Stub the PDF extractor BEFORE importing RefInput so the component picks
// up the mock. Vitest hoists `vi.mock` to the top of the file regardless of
// its source position, but co-locating it here keeps the intent clear.
vi.mock('@/lib/refs/pdf', () => ({
  extractPdfText: vi.fn(async () => 'PDF_EXTRACTED_TEXT'),
}));

import { RefInput } from './RefInput';
import { extractPdfText } from '@/lib/refs/pdf';

type FetchFn = typeof globalThis.fetch;

describe('RefInput', () => {
  let fetchSpy: ReturnType<typeof vi.fn<FetchFn>> & FetchFn;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    fetchSpy = vi.fn<FetchFn>() as ReturnType<typeof vi.fn<FetchFn>> & FetchFn;
    // Default mock: the URL-fetch route returns this body.
    fetchSpy.mockResolvedValue(
      new Response(JSON.stringify({ title: '', text: 'URL_BODY' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    globalThis.fetch = fetchSpy;
    (extractPdfText as unknown as ReturnType<typeof vi.fn>).mockClear();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('paste-only: emits a single paste Ref', async () => {
    const onRefs = vi.fn();
    render(<RefInput onRefs={onRefs} />);

    fireEvent.change(screen.getByTestId('ref-paste'), {
      target: { value: 'hello world' },
    });
    fireEvent.click(screen.getByTestId('ref-submit'));

    await waitFor(() => {
      expect(onRefs).toHaveBeenCalledTimes(1);
    });
    const refs = onRefs.mock.calls[0][0] as Ref[];
    expect(refs).toEqual([
      { kind: 'paste', name: 'paste-1', text: 'hello world' },
    ]);
  });

  it('markdown file upload: reads contents and emits a file Ref', async () => {
    const onRefs = vi.fn();
    render(<RefInput onRefs={onRefs} />);

    const file = new File(['# Title'], 'notes.md', { type: 'text/markdown' });
    const input = screen.getByTestId('ref-files') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [file] } });

    fireEvent.click(screen.getByTestId('ref-submit'));

    await waitFor(() => {
      expect(onRefs).toHaveBeenCalledTimes(1);
    });
    const refs = onRefs.mock.calls[0][0] as Ref[];
    expect(refs).toEqual([
      { kind: 'file', name: 'notes.md', text: '# Title' },
    ]);
  });

  it('pdf file upload: routes through extractPdfText spy', async () => {
    const onRefs = vi.fn();
    render(<RefInput onRefs={onRefs} />);

    const pdfBytes = new Uint8Array([1, 2, 3, 4]);
    const file = new File([pdfBytes], 'doc.pdf', { type: 'application/pdf' });
    const input = screen.getByTestId('ref-files') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [file] } });

    fireEvent.click(screen.getByTestId('ref-submit'));

    await waitFor(() => {
      expect(onRefs).toHaveBeenCalledTimes(1);
    });
    expect(extractPdfText).toHaveBeenCalledTimes(1);
    const refs = onRefs.mock.calls[0][0] as Ref[];
    expect(refs).toEqual([
      { kind: 'file', name: 'doc.pdf', text: 'PDF_EXTRACTED_TEXT' },
    ]);
  });

  it('url list: POSTs /api/fetch-url for each line and emits url Refs', async () => {
    const onRefs = vi.fn();
    render(<RefInput onRefs={onRefs} />);

    fireEvent.change(screen.getByTestId('ref-urls'), {
      target: { value: 'https://example.com/foo' },
    });
    fireEvent.click(screen.getByTestId('ref-submit'));

    await waitFor(() => {
      expect(onRefs).toHaveBeenCalledTimes(1);
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const callArgs = fetchSpy.mock.calls[0];
    expect(callArgs[0]).toBe('/api/fetch-url');
    const init = callArgs[1] as RequestInit;
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({
      url: 'https://example.com/foo',
    });

    const refs = onRefs.mock.calls[0][0] as Ref[];
    expect(refs).toEqual([
      { kind: 'url', name: 'https://example.com/foo', text: 'URL_BODY' },
    ]);
  });

  it('mixed inputs: emits Refs once, in input-order (paste, files, urls)', async () => {
    const onRefs = vi.fn();
    render(<RefInput onRefs={onRefs} />);

    fireEvent.change(screen.getByTestId('ref-paste'), {
      target: { value: 'hello world' },
    });
    const mdFile = new File(['# Title'], 'notes.md', {
      type: 'text/markdown',
    });
    fireEvent.change(screen.getByTestId('ref-files'), {
      target: { files: [mdFile] },
    });
    fireEvent.change(screen.getByTestId('ref-urls'), {
      target: { value: 'https://example.com/foo' },
    });
    fireEvent.click(screen.getByTestId('ref-submit'));

    await waitFor(() => {
      expect(onRefs).toHaveBeenCalledTimes(1);
    });
    const refs = onRefs.mock.calls[0][0] as Ref[];
    expect(refs).toEqual([
      { kind: 'paste', name: 'paste-1', text: 'hello world' },
      { kind: 'file', name: 'notes.md', text: '# Title' },
      { kind: 'url', name: 'https://example.com/foo', text: 'URL_BODY' },
    ]);
  });
});
