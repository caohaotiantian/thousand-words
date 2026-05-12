/**
 * Phase 9 T9.1 — End-to-end happy path (design §A10).
 *
 * Scenario (5 steps from §A10):
 *  1. User enters prompt + one paste reference.
 *  2. Mock AI returns a flowchart fenced block (parsed result).
 *  3. App emits a `load` postMessage to the iframe with `action: 'load'`
 *     and `xml` starting with `<mxfile`.
 *  4. Test injects a synthetic `save` event with edited XML carrying an
 *     extra node.
 *  5. Click "Download Mermaid"; assert `triggerDownload` was invoked with
 *     mermaid text that contains the extra node label.
 *
 * Mocking strategy (per Phase 9 brief):
 *  - `@/lib/ai/client` is fully mocked so the network is never touched and
 *    we control the parsed result.
 *  - `@/lib/svg` is partial-mocked: `triggerDownload` is a spy (jsdom
 *    cannot actually save files), `downloadSvg` / `downloadMermaid` are
 *    the real implementations so the registry's `drawioToMermaid` runs
 *    against the synthetic edited XML.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('@/lib/ai/client', () => ({
  generateMermaid: vi.fn(async () => ({
    mermaid: 'flowchart TD\nA-->B',
    type: 'flowchart',
  })),
}));

vi.mock('@/lib/svg', async () => {
  const actual = await vi.importActual<typeof import('@/lib/svg')>('@/lib/svg');
  return { ...actual, triggerDownload: vi.fn() };
});

// We mock `mermaid` to avoid the real package's heavy parser from running
// in jsdom (CodeFallback would also exercise it on the chart-like path,
// but Phase 9's e2e drives the canvas path; the mock here is purely a
// safety net for incidental imports).
vi.mock('mermaid', () => ({
  default: {
    initialize: vi.fn(),
    render: vi.fn().mockResolvedValue({ svg: '<svg />' }),
  },
}));

import Page from './page';
import { triggerDownload } from '@/lib/svg';

const EMBED_ORIGIN = 'https://embed.diagrams.net';

/**
 * Synthetic edited mxfile carrying an extra rectangular node whose label
 * `THOUSAND_WORDS_EXTRA_NODE` is what the test asserts in the final
 * Download-Mermaid payload. Shape style `rounded=0;whiteSpace=wrap;html=1`
 * matches Phase 7 m2d's emission for plain rectangles so d2m classifies
 * it correctly.
 */
const EDITED_XML =
  '<mxfile host="thousand-words">' +
  '<diagram id="flowchart" name="Flowchart">' +
  '<!-- tw:flowchart-direction=TD -->' +
  '<mxGraphModel dx="800" dy="600" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1">' +
  '<root>' +
  '<mxCell id="0"/>' +
  '<mxCell id="1" parent="0"/>' +
  '<mxCell id="2" value="A" style="rounded=0;whiteSpace=wrap;html=1;" vertex="1" parent="1">' +
  '<mxGeometry x="0" y="0" width="120" height="40" as="geometry"/>' +
  '</mxCell>' +
  '<mxCell id="3" value="B" style="rounded=0;whiteSpace=wrap;html=1;" vertex="1" parent="1">' +
  '<mxGeometry x="160" y="0" width="120" height="40" as="geometry"/>' +
  '</mxCell>' +
  '<mxCell id="4" value="THOUSAND_WORDS_EXTRA_NODE" style="rounded=0;whiteSpace=wrap;html=1;" vertex="1" parent="1">' +
  '<mxGeometry x="320" y="0" width="200" height="40" as="geometry"/>' +
  '</mxCell>' +
  '<mxCell id="5" value="" style="endArrow=classic;html=1;" edge="1" source="2" target="3" parent="1">' +
  '<mxGeometry relative="1" as="geometry"/>' +
  '</mxCell>' +
  '</root>' +
  '</mxGraphModel>' +
  '</diagram>' +
  '</mxfile>';

function seedConfig(): void {
  localStorage.setItem(
    'tw:config',
    JSON.stringify({
      __v: 1,
      provider: 'anthropic',
      baseUrl: 'https://example.test/v1',
      apiKey: 'sk-test',
      model: 'claude-test',
    }),
  );
}

beforeEach(() => {
  localStorage.clear();
  seedConfig();
  vi.mocked(triggerDownload).mockClear();
});

afterEach(() => {
  cleanup();
});

describe('app/page — A10 end-to-end happy path', () => {
  it('drives prompt → generate → drawio load → save → Download Mermaid', async () => {
    render(<Page />);

    // ---- Step 1: prompt + one paste reference ------------------------------
    // RefInput renders inside the page (the config dialog stays closed
    // because we seeded `tw:config`). Fill the paste textarea and submit.
    const pasteArea = await screen.findByTestId('ref-paste');
    fireEvent.change(pasteArea, {
      target: { value: 'Background context: a simple A→B system.' },
    });
    fireEvent.click(screen.getByTestId('ref-submit'));

    // The page receives the Ref[] via `onRefs`. There's no synchronous
    // assertion to make here — the next step depends on the prompt input,
    // which we fill regardless of ref ingestion timing.
    const promptInput = screen.getByTestId('prompt-input');
    fireEvent.change(promptInput, {
      target: { value: 'Describe the flow from A to B.' },
    });

    // ---- Step 2: click Generate; mocked AI resolves the flowchart ---------
    fireEvent.click(screen.getByTestId('generate-btn'));

    // Wait for Router to mount the DrawioFrame after `mermaid` state is set.
    const iframe = await screen.findByTestId<HTMLIFrameElement>('drawio-frame');
    expect(iframe.getAttribute('src') ?? '').toMatch(
      /^https:\/\/embed\.diagrams\.net\/\?embed=1&proto=json/,
    );

    // ---- Step 3: drive init → assert host posts {action:'load', xml:'<mxfile...'} ----
    const cw = iframe.contentWindow;
    if (cw === null) throw new Error('iframe.contentWindow is null in jsdom');
    const postSpy = vi.spyOn(cw, 'postMessage');

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: { event: 'init' },
          origin: EMBED_ORIGIN,
        }),
      );
    });

    expect(postSpy).toHaveBeenCalledTimes(1);
    const [payloadRaw, targetOrigin] = postSpy.mock.calls[0] as [unknown, string];
    expect(targetOrigin).toBe(EMBED_ORIGIN);
    const decoded =
      typeof payloadRaw === 'string'
        ? (JSON.parse(payloadRaw) as { action?: string; xml?: string })
        : (payloadRaw as { action?: string; xml?: string });
    expect(decoded.action).toBe('load');
    expect(typeof decoded.xml).toBe('string');
    expect(decoded.xml ?? '').toMatch(/^<mxfile/);

    // ---- Step 4: drive a synthetic `save` with edited XML ------------------
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: { event: 'save', xml: EDITED_XML },
          origin: EMBED_ORIGIN,
        }),
      );
    });

    // ---- Step 5: click Download Mermaid; assert triggerDownload payload ----
    fireEvent.click(screen.getByTestId('download-mermaid-btn'));

    await waitFor(() => {
      expect(vi.mocked(triggerDownload)).toHaveBeenCalledTimes(1);
    });
    const call = vi.mocked(triggerDownload).mock.calls[0] as [string, string, string];
    const [filename, content, mime] = call;
    expect(typeof filename).toBe('string');
    expect(filename.length).toBeGreaterThan(0);
    expect(mime).toMatch(/^text\//);
    // The real flowchart d2m converter parses EDITED_XML and emits Mermaid
    // whose node-label set includes the extra node's `value` attribute.
    expect(content).toContain('THOUSAND_WORDS_EXTRA_NODE');
  });
});
