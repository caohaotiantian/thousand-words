/**
 * Acceptance A12 — canvas-path row + pending-converter fallback row.
 *
 * Constructs a fixture registry with only `flowchart` implemented and a
 * stub converter, then asserts:
 *  - Canvas path: `Router diagramType='flowchart'` renders an
 *    `iframe[src*='embed.diagrams.net']` whose `data-xml` attribute
 *    equals the XML returned by the stub converter.
 *  - Pending-converter fallback: `Router diagramType='mindmap'` (graph-like
 *    but not implemented in the fixture) renders the CodeFallback path
 *    (no iframe).
 *
 * Does NOT mutate `DEFAULT_REGISTRY` — the fixture registry is injected
 * via the Router's `registry` prop.
 */
import { describe, expect, it, vi } from 'vitest';
import { render, cleanup } from '@testing-library/react';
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

    const iframe = container.querySelector("iframe[src*='embed.diagrams.net']");
    expect(iframe).not.toBeNull();
    expect(iframe?.getAttribute('data-xml')).toBe(STUB_XML);
    expect(container.querySelector("textarea[data-testid='mermaid-code']")).toBeNull();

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
