'use client';

import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { ProviderConfig } from '@/components/ProviderConfig';
import { RefInput } from '@/components/RefInput';
import { Router } from '@/components/Router';
import { Filename, makeDefaultFilename } from '@/components/Filename';
import { NotesPanel } from '@/components/NotesPanel';
import type { DrawioFrameHandle } from '@/components/DrawioFrame';
import { generateMermaid } from '@/lib/ai/client';
import {
  downloadMermaid,
  downloadSvg,
  triggerDownload,
  type EditorMode,
  type ExportState,
} from '@/lib/svg';
import {
  loadConfig,
  loadCurrent,
  saveCurrent,
  type ProviderConfigState,
  type Ref as StoreRef,
} from '@/lib/store';
import { chooseEditor } from '@/lib/router';
import { DEFAULT_REGISTRY, type DiagramType } from '@/lib/converters/registry';

/**
 * Phase 9 page glue (design §A10, T9.2). Composes the components shipped
 * by Phases 2-8 into the end-to-end happy path:
 *
 *  ProviderConfig (Phase 2, auto-opens on first visit)
 *  RefInput       (Phase 4, surfaces a Ref[] to this page)
 *  Prompt textarea + Generate button (page-local; calls AI client)
 *  Router         (Phase 5/6, dispatches canvas vs code editor)
 *  Filename       (Phase 8, sanitised input + 350ms debounce persist)
 *  Download SVG / Download Mermaid buttons (Phase 8 lib/svg)
 *  NotesPanel     (Phase 8, surfaces converter notes when any exist)
 *
 * No new exported modules are introduced — this file is the only Phase 9
 * source addition besides the matching e2e test.
 */

/** Render the user-typed prompt plus each Ref's text into a single string
 * for the AI request body. Refs are concatenated in input-order with their
 * `name` as a small heading so the model can attribute context. */
function composePrompt(prompt: string, refs: StoreRef[]): string {
  if (refs.length === 0) return prompt;
  const refBlocks = refs
    .map((r) => `### ${r.kind}: ${r.name}\n${r.text}`)
    .join('\n\n');
  return `${prompt}\n\n${refBlocks}`;
}

export default function Page(): ReactElement {
  // `config` mirrors localStorage. `null` until the mount effect resolves;
  // after that, `null` means no config (dialog auto-opens) and a value
  // means the user is configured.
  const [config, setConfig] = useState<ProviderConfigState | null>(null);
  const [showConfig, setShowConfig] = useState<boolean | null>(null);

  const [prompt, setPrompt] = useState<string>('');
  const [refs, setRefs] = useState<StoreRef[]>([]);
  const [mermaid, setMermaid] = useState<string>('');
  const [diagramType, setDiagramType] = useState<string>('');
  const [drawioXml, setDrawioXml] = useState<string>('');
  const [filename, setFilename] = useState<string>(() => makeDefaultFilename(new Date()));
  const [generating, setGenerating] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string>('');
  // Converter notes are surfaced by NotesPanel when non-empty; Phase 9
  // keeps this empty by default and lets future phases populate it.
  const [notes] = useState<string[]>([]);

  // Ref forwarded through Router to DrawioFrame so "Download SVG" can
  // round-trip an `export` postMessage when the canvas branch is active.
  const drawioFrameRef = useRef<DrawioFrameHandle | null>(null);

  useEffect(() => {
    const persistedConfig = loadConfig();
    setConfig(persistedConfig);
    setShowConfig(persistedConfig === null);

    const persistedCurrent = loadCurrent();
    if (persistedCurrent !== null) {
      setPrompt(persistedCurrent.prompt);
      setRefs(persistedCurrent.refs);
      setMermaid(persistedCurrent.mermaid);
      setDiagramType(persistedCurrent.diagramType);
      setDrawioXml(persistedCurrent.drawioXml);
      if (persistedCurrent.filename !== '') setFilename(persistedCurrent.filename);
    }
  }, []);

  /** Editor mode used by the export helpers. Mirrors what Router will
   * render: if the type routes to canvas (per registry membership), we
   * export via the canvas path; otherwise we export the code text. The
   * R1 fallback (canvas → code on iframe timeout) is internal to Router
   * in Phase 9 and is not surfaced here. */
  const editorMode: EditorMode = useMemo(() => {
    return chooseEditor(diagramType as DiagramType, DEFAULT_REGISTRY);
  }, [diagramType]);

  function persistCurrent(partial: {
    prompt?: string;
    refs?: StoreRef[];
    mermaid?: string;
    diagramType?: string;
    drawioXml?: string;
    filename?: string;
  }): void {
    const existing = loadCurrent();
    saveCurrent({
      __v: 1,
      prompt: partial.prompt ?? existing?.prompt ?? prompt,
      refs: partial.refs ?? existing?.refs ?? refs,
      mermaid: partial.mermaid ?? existing?.mermaid ?? mermaid,
      drawioXml: partial.drawioXml ?? existing?.drawioXml ?? drawioXml,
      diagramType: partial.diagramType ?? existing?.diagramType ?? diagramType,
      filename: partial.filename ?? existing?.filename ?? filename,
      updatedAt: Date.now(),
    });
  }

  async function onGenerate(): Promise<void> {
    if (config === null) {
      // No provider configured — open the dialog instead of silently failing
      // (engineering norm: "No silent fallbacks for misconfiguration").
      setShowConfig(true);
      return;
    }
    setGenerating(true);
    setErrorMessage('');
    try {
      const composed = composePrompt(prompt, refs);
      const { mermaid: newMermaid, type } = await generateMermaid(config, composed);
      setMermaid(newMermaid);
      setDiagramType(type);
      // Reset any prior drawio XML; the iframe will re-emit from the fresh
      // mermaid through Router's internal `mermaidToDrawio` call.
      setDrawioXml('');
      persistCurrent({ mermaid: newMermaid, diagramType: type, drawioXml: '' });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setGenerating(false);
    }
  }

  function onDrawioXml(xml: string): void {
    setDrawioXml(xml);
    persistCurrent({ drawioXml: xml });
  }

  function onMermaidChange(next: string): void {
    setMermaid(next);
    persistCurrent({ mermaid: next });
  }

  function currentExportState(): ExportState {
    return {
      editorMode,
      diagramType,
      mermaid,
      drawioXml,
      drawioFrameRef,
    };
  }

  async function onDownloadSvg(): Promise<void> {
    try {
      const svg = await downloadSvg(currentExportState());
      triggerDownload(`${filename}.svg`, svg, 'image/svg+xml');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    }
  }

  function onDownloadMermaid(): void {
    try {
      const text = downloadMermaid(currentExportState());
      triggerDownload(`${filename}.mmd`, text, 'text/plain');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    }
  }

  // Wait for the mount effect before rendering, so SSR + first paint
  // don't briefly show the dialog when a config is in fact persisted.
  if (showConfig === null) {
    return <main data-testid="app-root" />;
  }

  return (
    <main data-testid="app-root" className="flex flex-col gap-4 p-4">
      {showConfig === true && (
        <ProviderConfig
          onSaved={(saved) => {
            setConfig(saved);
            setShowConfig(false);
          }}
        />
      )}

      {showConfig === false && (
        <>
          <button
            type="button"
            data-testid="open-config-btn"
            onClick={() => setShowConfig(true)}
          >
            Edit provider config
          </button>

          <RefInput onRefs={setRefs} />

          <label className="flex flex-col gap-1">
            <span>Prompt</span>
            <textarea
              data-testid="prompt-input"
              value={prompt}
              onChange={(e) => {
                setPrompt(e.target.value);
                persistCurrent({ prompt: e.target.value });
              }}
              rows={4}
            />
          </label>

          <button
            type="button"
            data-testid="generate-btn"
            disabled={generating}
            onClick={() => {
              void onGenerate();
            }}
          >
            {generating ? 'Generating…' : 'Generate'}
          </button>

          {errorMessage !== '' && (
            <div role="alert" data-testid="generate-error">
              {errorMessage}
            </div>
          )}

          {mermaid !== '' && (
            <>
              <Router
                diagramType={diagramType}
                mermaid={mermaid}
                onMermaidChange={onMermaidChange}
                onDrawioXml={onDrawioXml}
                drawioFrameRef={drawioFrameRef}
              />

              <Filename value={filename} onChange={setFilename} />

              <div className="flex flex-row gap-2">
                <button
                  type="button"
                  data-testid="download-svg-btn"
                  onClick={() => {
                    void onDownloadSvg();
                  }}
                >
                  Download SVG
                </button>
                <button
                  type="button"
                  data-testid="download-mermaid-btn"
                  onClick={onDownloadMermaid}
                >
                  Download Mermaid
                </button>
              </div>

              <NotesPanel notes={notes} />
            </>
          )}
        </>
      )}
    </main>
  );
}
