/**
 * Phase 8 T8.3 — `downloadSvg` / `downloadMermaid` dispatch (design D8).
 *
 * Three SVG paths under test (strict argument-equality, exhaustive
 * "the other path is NOT called" assertions per design D8):
 *
 *  1. drawio-canvas — `editorMode === 'canvas'`, draw.io healthy: helper
 *     calls `drawioFrameRef.current.exportSvg(drawioXml)`, decodes the
 *     returned `data:image/svg+xml;base64,<…>` URL, returns the bytes.
 *     `mermaid.render` is NOT invoked.
 *  2. mermaid-render (chart-like) — `editorMode === 'code'`,
 *     `diagramType === 'pie'`: helper calls
 *     `mermaid.render('tw-export', state.mermaid)` and returns the
 *     `svg` field verbatim. `exportSvg` is NOT invoked.
 *  3. mermaid-render under R1 fallback — `editorMode === 'code'`,
 *     `diagramType === 'flowchart'` (graph-like in code mode because
 *     the draw.io iframe timed out): same mermaid-render path; the
 *     canvas path is NOT invoked even though the type is graph-like.
 *
 * `downloadMermaid` is covered with a stub converter swapped into the
 * registry (the test mocks `getConverter` so it doesn't depend on
 * Phase 7 converter internals beyond the interface).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// --- mermaid mock --------------------------------------------------------
//
// The svg helper imports mermaid via `import mermaid from 'mermaid'`. We
// stub `render` so the test asserts exact arguments + return value and
// avoids the heavy mermaid parser path under jsdom.
vi.mock('mermaid', () => ({
  default: {
    initialize: vi.fn(),
    render: vi.fn(),
  },
}));

import mermaid from 'mermaid';
import type { DrawioFrameHandle } from '@/components/DrawioFrame';
import * as registry from '@/lib/converters/registry';
import { downloadSvg, downloadMermaid, type ExportState } from './svg';

const mermaidMock = mermaid as unknown as {
  render: ReturnType<typeof vi.fn>;
};

function makeRefStub(exportSvg: (xml: string) => Promise<string>): {
  current: DrawioFrameHandle | null;
  exportSvgSpy: ReturnType<typeof vi.fn>;
} {
  const exportSvgSpy = vi.fn(exportSvg);
  const handle: DrawioFrameHandle = { exportSvg: exportSvgSpy };
  return { current: handle, exportSvgSpy };
}

beforeEach(() => {
  mermaidMock.render.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('downloadSvg', () => {
  it('drawio-canvas: decodes the iframe data URL and returns SVG bytes; mermaid.render NOT called', async () => {
    const dataUrl = 'data:image/svg+xml;base64,PHN2Zy8+'; // '<svg/>' in base64
    const { current, exportSvgSpy } = makeRefStub(async () => dataUrl);
    const state: ExportState = {
      editorMode: 'canvas',
      diagramType: 'flowchart',
      mermaid: 'flowchart TD\nA-->B',
      drawioXml: '<mxfile><diagram>X</diagram></mxfile>',
      drawioFrameRef: { current: current },
    };

    const bytes = await downloadSvg(state);

    expect(exportSvgSpy).toHaveBeenCalledTimes(1);
    expect(exportSvgSpy).toHaveBeenCalledWith(state.drawioXml);
    expect(bytes).toBe('<svg/>');
    expect(mermaidMock.render).not.toHaveBeenCalled();
  });

  it('mermaid-render (chart-like, code mode): calls mermaid.render with the exact text and returns svg; exportSvg NOT called', async () => {
    mermaidMock.render.mockResolvedValue({ svg: '<svg id="m"/>' });
    const { current, exportSvgSpy } = makeRefStub(async () => {
      throw new Error('exportSvg should not be called');
    });
    const state: ExportState = {
      editorMode: 'code',
      diagramType: 'pie',
      mermaid: 'pie title T\n  "A" : 1',
      drawioXml: '',
      drawioFrameRef: { current: current },
    };

    const bytes = await downloadSvg(state);

    expect(mermaidMock.render).toHaveBeenCalledTimes(1);
    expect(mermaidMock.render).toHaveBeenCalledWith('tw-export', state.mermaid);
    expect(bytes).toBe('<svg id="m"/>');
    expect(exportSvgSpy).not.toHaveBeenCalled();
  });

  it('R1 fallback (graph-like in code mode): selects mermaid-render; exportSvg NOT called', async () => {
    mermaidMock.render.mockResolvedValue({ svg: '<svg id="r1"/>' });
    const { current, exportSvgSpy } = makeRefStub(async () => {
      throw new Error('exportSvg should not be called under R1 fallback');
    });
    const state: ExportState = {
      editorMode: 'code',
      diagramType: 'flowchart',
      mermaid: 'flowchart TD\nA-->B',
      drawioXml: '<mxfile/>',
      drawioFrameRef: { current: current },
    };

    const bytes = await downloadSvg(state);

    expect(mermaidMock.render).toHaveBeenCalledTimes(1);
    expect(mermaidMock.render).toHaveBeenCalledWith('tw-export', state.mermaid);
    expect(bytes).toBe('<svg id="r1"/>');
    expect(exportSvgSpy).not.toHaveBeenCalled();
  });
});

describe('downloadMermaid', () => {
  it('canvas mode: runs the registry converter on drawio XML and returns its text', () => {
    const stub: registry.Converter = {
      mermaidToDrawio: () => ({ xml: '', notes: [] }),
      drawioToMermaid: vi.fn(() => ({ text: 'flowchart TD\nA-->B', notes: [] })),
    };
    const stubRegistry: registry.ConverterRegistry = {
      implemented: new Set<registry.DiagramType>(['flowchart']),
      getConverter: vi.fn(() => stub),
    };
    const state: ExportState = {
      editorMode: 'canvas',
      diagramType: 'flowchart',
      mermaid: 'stale',
      drawioXml: '<mxfile><diagram>X</diagram></mxfile>',
      drawioFrameRef: { current: null },
    };

    const text = downloadMermaid(state, stubRegistry);

    expect(stubRegistry.getConverter).toHaveBeenCalledWith('flowchart');
    expect(stub.drawioToMermaid).toHaveBeenCalledWith(state.drawioXml, 'flowchart');
    expect(text).toBe('flowchart TD\nA-->B');
  });

  it('code mode: returns the mermaid text directly (no converter call)', () => {
    const getConverter = vi.fn();
    const stubRegistry: registry.ConverterRegistry = {
      implemented: new Set<registry.DiagramType>(['flowchart']),
      getConverter,
    };
    const state: ExportState = {
      editorMode: 'code',
      diagramType: 'pie',
      mermaid: 'pie title T\n  "A" : 1',
      drawioXml: '',
      drawioFrameRef: { current: null },
    };

    const text = downloadMermaid(state, stubRegistry);

    expect(text).toBe(state.mermaid);
    expect(getConverter).not.toHaveBeenCalled();
  });
});
