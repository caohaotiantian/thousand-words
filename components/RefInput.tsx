'use client';

import { useState, type ReactElement } from 'react';
import { extractPdfText } from '@/lib/refs/pdf';
import type { Ref } from '@/lib/store';

/**
 * Reference input panel (design D2, §K5a, §K5b; Phase-4 task T4.7).
 *
 * Three input surfaces:
 *  - Paste textarea: produces one `{kind: 'paste'}` Ref when non-empty.
 *  - File picker (.pdf/.md/.txt, multiple): one `{kind: 'file'}` Ref per
 *    file. PDFs go through `extractPdfText`; text files are read with
 *    `File.text()`.
 *  - URL list textarea (one URL per line): one `{kind: 'url'}` Ref per
 *    non-empty line. Each line is POSTed to `/api/fetch-url`; the route
 *    returns `{ title, text }` and we store `text` (Ref.name keeps the
 *    original URL per design §K5b).
 *
 * Submit collects all three in input-order and invokes `onRefs(refs)`
 * exactly once. Phase 4 stops at the callback — wiring into `app/page.tsx`
 * is deferred to Phase 9.
 */

export interface RefInputProps {
  onRefs: (refs: Ref[]) => void;
}

async function readTextFile(file: File): Promise<string> {
  return file.text();
}

async function readPdfFile(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  return extractPdfText(buffer);
}

async function fetchUrlBody(url: string): Promise<string> {
  const res = await fetch('/api/fetch-url', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url }),
  });
  if (!res.ok) {
    // Surface a placeholder so the diagram generation can still proceed
    // with the other refs. The page-level error handling can decide what
    // to do; Phase 4 keeps this component free of toast/banner concerns.
    return '';
  }
  const data = (await res.json()) as { title?: string; text?: string };
  return data.text ?? '';
}

export function RefInput({ onRefs }: RefInputProps): ReactElement {
  const [paste, setPaste] = useState<string>('');
  const [files, setFiles] = useState<File[]>([]);
  const [urls, setUrls] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);

  const handleSubmit = async (): Promise<void> => {
    setSubmitting(true);
    try {
      const refs: Ref[] = [];

      const trimmedPaste = paste.trim();
      if (trimmedPaste.length > 0) {
        // Design §K6: paste Ref `name` is a stable label. We use a single
        // slot per submit (`paste-1`) — Phase 4 has no multi-paste UI.
        refs.push({ kind: 'paste', name: 'paste-1', text: paste });
      }

      for (const file of files) {
        const lower = file.name.toLowerCase();
        const text = lower.endsWith('.pdf')
          ? await readPdfFile(file)
          : await readTextFile(file);
        refs.push({ kind: 'file', name: file.name, text });
      }

      const urlLines = urls
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      for (const url of urlLines) {
        const text = await fetchUrlBody(url);
        refs.push({ kind: 'url', name: url, text });
      }

      onRefs(refs);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div data-testid="ref-input" className="flex flex-col gap-3 p-4">
      <label className="flex flex-col gap-1">
        <span>Paste reference text</span>
        <textarea
          data-testid="ref-paste"
          value={paste}
          onChange={(e) => setPaste(e.target.value)}
          rows={4}
        />
      </label>

      <label className="flex flex-col gap-1">
        <span>Upload files (.pdf, .md, .txt)</span>
        <input
          data-testid="ref-files"
          type="file"
          multiple
          accept=".pdf,.md,.txt"
          onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
        />
      </label>

      <label className="flex flex-col gap-1">
        <span>URLs (one per line)</span>
        <textarea
          data-testid="ref-urls"
          value={urls}
          onChange={(e) => setUrls(e.target.value)}
          rows={3}
        />
      </label>

      <button
        type="button"
        data-testid="ref-submit"
        disabled={submitting}
        onClick={() => {
          void handleSubmit();
        }}
      >
        {submitting ? 'Processing…' : 'Use these references'}
      </button>
    </div>
  );
}
