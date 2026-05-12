/**
 * Acceptance A12 — canvas-path row + pending-converter fallback row.
 *
 * Constructs a fixture registry with only `flowchart` implemented and a
 * stub converter, then asserts:
 *  - Canvas path: `Router diagramType='flowchart'` renders an
 *    `iframe[src*='embed.diagrams.net']` and, on the iframe's `init`
 *    handshake, the host posts back a `load` action carrying the XML
 *    returned by the stub converter. (Phase 5 originally checked a
 *    placeholder `data-xml` attribute; Phase 6 swaps in the real
 *    DrawioFrame which exchanges XML via postMessage per design §K2 T2.)
 *  - Pending-converter fallback: `Router diagramType='mindmap'` (graph-like
 *    but not implemented in the fixture) renders the CodeFallback path
 *    (no iframe).
 *
 * Does NOT mutate `DEFAULT_REGISTRY` — the fixture registry is injected
 * via the Router's `registry` prop.
 */
import { describe, expect, it, vi } from 'vitest';
import { act, render, cleanup } from '@testing-library/react';
import { Router } from './Router';
import type { Converter, ConverterRegistry, DiagramType } from '@/lib/converters/registry';

vi.mock('mermaid', () => ({
  default: {
    initialize: vi.fn(),
    render: vi.fn().mockResolvedValue({ svg: '<svg data-stub="1" />' }),
  },
}));

const STUB_XML = '<mxfile><diagram><mxGraphModel/></diagram></mxfile>';

const STUB_CONVERTER: Converter = {
  mermaidToDrawio: () => ({ xml: STUB_XML, notes: [] }),
  drawioToMermaid: () => ({ text: '', notes: [] }),
};

const fixtureRegistry: ConverterRegistry = {
  implemented: new Set<DiagramType>(['flowchart']),
  getConverter: () => STUB_CONVERTER,
};

describe('Router (A12)', () => {
  it('canvas path: renders the draw.io iframe with XML from the converter', () => {
    const { container } = render(
      <Router
        diagramType="flowchart"
        mermaid={'flowchart TD\nA-->B'}
        onMermaidChange={() => {}}
        registry={fixtureRegistry}
      />,
    );

    const iframe = container.querySelector<HTMLIFrameElement>(
      "iframe[src*='embed.diagrams.net']",
    );
    expect(iframe).not.toBeNull();
    expect(container.querySelector("textarea[data-testid='mermaid-code']")).toBeNull();

    // The converter's XML now travels via postMessage rather than a
    // `data-xml` attribute. Drive an `init` handshake from the embed
    // origin and assert the host posts back a `load` containing STUB_XML.
    const cw = iframe?.contentWindow ?? null;
    if (cw === null) throw new Error('iframe.contentWindow is null in jsdom');
    const postSpy = vi.spyOn(cw, 'postMessage');
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: { event: 'init' },
          origin: 'https://embed.diagrams.net',
        }),
      );
    });
    expect(postSpy).toHaveBeenCalledTimes(1);
    const [payload] = postSpy.mock.calls[0] as [unknown, string];
    const decoded = typeof payload === 'string' ? (JSON.parse(payload) as unknown) : payload;
    expect(decoded).toEqual({ action: 'load', xml: STUB_XML, autosave: 1 });

    cleanup();
  });

  it('pending-converter fallback: graph-like type without an implemented converter falls to CodeFallback', () => {
    const { container } = render(
      <Router
        diagramType="mindmap"
        mermaid={'mindmap\n  root\n    A\n    B'}
        onMermaidChange={() => {}}
        registry={fixtureRegistry}
      />,
    );

    expect(container.querySelector("iframe[src*='embed.diagrams.net']")).toBeNull();
    expect(container.querySelector("textarea[data-testid='mermaid-code']")).not.toBeNull();
    expect(container.querySelector("[data-testid='mermaid-preview']")).not.toBeNull();

    cleanup();
  });
});
