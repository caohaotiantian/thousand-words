/**
 * Phase 6 — Router integration with the real DrawioFrame (T6.5).
 *
 * Asserts that:
 *  - With `diagramType='flowchart'` and a fixture registry whose converter
 *    returns a known XML, the Router mounts the real DrawioFrame
 *    (`iframe[data-testid='drawio-frame']`).
 *  - DrawioFrame attaches a `message` listener on `window` (spy on
 *    `window.addEventListener`).
 *  - On a synthetic `init` message from the embed.diagrams.net origin,
 *    the iframe receives a `load` postMessage with the stub XML.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { Router } from './Router';
import type { Converter, ConverterRegistry, DiagramType } from '@/lib/converters/registry';

const EMBED_ORIGIN = 'https://embed.diagrams.net';
const STUB_XML = '<mxfile><diagram>STUB</diagram></mxfile>';

const STUB_CONVERTER: Converter = {
  mermaidToDrawio: () => ({ xml: STUB_XML, notes: [] }),
  drawioToMermaid: () => ({ text: '', notes: [] }),
};

const fixtureRegistry: ConverterRegistry = {
  implemented: new Set<DiagramType>(['flowchart']),
  getConverter: () => STUB_CONVERTER,
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Router integration with real DrawioFrame (T6.5)', () => {
  it('canvas path mounts DrawioFrame and registers a window message listener', () => {
    const addSpy = vi.spyOn(window, 'addEventListener');
    const { container } = render(
      <Router
        diagramType="flowchart"
        mermaid={'flowchart TD\nA-->B'}
        onMermaidChange={() => {}}
        onDrawioXml={() => {}}
        registry={fixtureRegistry}
      />,
    );

    const iframe = container.querySelector<HTMLIFrameElement>(
      "iframe[data-testid='drawio-frame']",
    );
    expect(iframe).not.toBeNull();
    expect(iframe?.getAttribute('src') ?? '').toMatch(
      /^https:\/\/embed\.diagrams\.net\/\?embed=1&proto=json/,
    );

    const messageAttachments = addSpy.mock.calls.filter(
      ([eventName]) => eventName === 'message',
    );
    expect(messageAttachments.length).toBeGreaterThanOrEqual(1);
  });

  it("on synthetic 'init' message, the iframe receives a load postMessage with the stub XML", () => {
    const { container } = render(
      <Router
        diagramType="flowchart"
        mermaid={'flowchart TD\nA-->B'}
        onMermaidChange={() => {}}
        onDrawioXml={() => {}}
        registry={fixtureRegistry}
      />,
    );

    const iframe = container.querySelector<HTMLIFrameElement>(
      "iframe[data-testid='drawio-frame']",
    );
    if (iframe === null) throw new Error('DrawioFrame iframe not mounted');
    const cw = iframe.contentWindow;
    if (cw === null) throw new Error('iframe.contentWindow is null in jsdom');
    const postSpy = vi.spyOn(cw, 'postMessage');

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', { data: { event: 'init' }, origin: EMBED_ORIGIN }),
      );
    });

    expect(postSpy).toHaveBeenCalledTimes(1);
    const [payload, targetOrigin] = postSpy.mock.calls[0] as [unknown, string];
    expect(targetOrigin).toBe(EMBED_ORIGIN);
    const decoded =
      typeof payload === 'string' ? (JSON.parse(payload) as unknown) : payload;
    expect(decoded).toEqual({ action: 'load', xml: STUB_XML, autosave: 1 });
  });
});
