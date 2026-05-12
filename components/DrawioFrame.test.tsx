// Phase 6 T6.1 — DrawioFrame postMessage handshake (design §K2 T2, R1).
// T6.3 exportSvg coverage lives in ExportSvg.test.tsx.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { DrawioFrame } from './DrawioFrame';

const EMBED_ORIGIN = 'https://embed.diagrams.net';

function getIframe(container: HTMLElement): HTMLIFrameElement {
  const el = container.querySelector<HTMLIFrameElement>(
    "iframe[data-testid='drawio-frame']",
  );
  if (el === null) throw new Error('DrawioFrame iframe not found in render output');
  return el;
}

function dispatchMessage(data: unknown, origin: string = EMBED_ORIGIN): void {
  act(() => {
    window.dispatchEvent(new MessageEvent('message', { data, origin }));
  });
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('DrawioFrame mount + postMessage handshake (T6.1)', () => {
  it("renders an iframe whose src starts with the embed.diagrams.net JSON-proto URL", () => {
    const { container } = render(
      <DrawioFrame xml="<mxfile/>" onSave={() => {}} />,
    );
    const iframe = getIframe(container);
    expect(iframe.getAttribute('src') ?? '').toMatch(
      /^https:\/\/embed\.diagrams\.net\/\?embed=1&proto=json/,
    );
  });

  it("on iframe 'init' message, posts back {action:'load', xml, autosave:1} to the iframe", () => {
    const xml = "<mxfile><diagram><mxGraphModel/></diagram></mxfile>";
    const { container } = render(<DrawioFrame xml={xml} onSave={() => {}} />);
    const iframe = getIframe(container);
    const cw = iframe.contentWindow;
    if (cw === null) throw new Error('iframe.contentWindow is null in jsdom');
    const postSpy = vi.spyOn(cw, 'postMessage');

    dispatchMessage({ event: 'init' });

    expect(postSpy).toHaveBeenCalledTimes(1);
    const [payload, targetOrigin] = postSpy.mock.calls[0] as [unknown, string];
    expect(targetOrigin).toBe(EMBED_ORIGIN);
    // The contract serializes JSON over postMessage; we accept either the
    // raw object form or a JSON string of the same shape.
    const decoded =
      typeof payload === 'string' ? (JSON.parse(payload) as unknown) : payload;
    expect(decoded).toEqual({ action: 'load', xml, autosave: 1 });
  });

  it("on iframe 'save' message, calls onSave with the xml payload", () => {
    const onSave = vi.fn();
    render(<DrawioFrame xml="<mxfile/>" onSave={onSave} />);

    const savedXml = '<mxfile><diagram>SAVED</diagram></mxfile>';
    dispatchMessage({ event: 'save', xml: savedXml });

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith(savedXml);
  });

  it("on iframe 'autosave' message, calls onSave with the xml payload (same handler)", () => {
    const onSave = vi.fn();
    render(<DrawioFrame xml="<mxfile/>" onSave={onSave} />);

    const autoXml = '<mxfile><diagram>AUTO</diagram></mxfile>';
    dispatchMessage({ event: 'autosave', xml: autoXml });

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith(autoXml);
  });

  it("calls onTimeout after 10s when no 'init' arrives", () => {
    vi.useFakeTimers();
    const onTimeout = vi.fn();
    render(<DrawioFrame xml="<mxfile/>" onSave={() => {}} onTimeout={onTimeout} />);

    act(() => {
      vi.advanceTimersByTime(10_001);
    });

    expect(onTimeout).toHaveBeenCalledTimes(1);
  });

  it("does NOT call onTimeout once the iframe acks load (init → host load → iframe load ack)", () => {
    vi.useFakeTimers();
    const onTimeout = vi.fn();
    const { container } = render(
      <DrawioFrame xml="<mxfile/>" onSave={() => {}} onTimeout={onTimeout} />,
    );
    const iframe = getIframe(container);
    const cw = iframe.contentWindow;
    if (cw === null) throw new Error('iframe.contentWindow is null in jsdom');
    vi.spyOn(cw, 'postMessage').mockImplementation(() => {});

    dispatchMessage({ event: 'init' });
    dispatchMessage({ event: 'load' });

    act(() => {
      vi.advanceTimersByTime(15_000);
    });

    expect(onTimeout).not.toHaveBeenCalled();
  });

  it("ignores messages from other origins (no postMessage back, no onSave)", () => {
    const onSave = vi.fn();
    const { container } = render(
      <DrawioFrame xml="<mxfile/>" onSave={onSave} />,
    );
    const iframe = getIframe(container);
    const cw = iframe.contentWindow;
    if (cw === null) throw new Error('iframe.contentWindow is null in jsdom');
    const postSpy = vi.spyOn(cw, 'postMessage');

    // Hostile origin sends both an init and a save — both must be dropped.
    dispatchMessage({ event: 'init' }, 'https://evil.example.com');
    dispatchMessage(
      { event: 'save', xml: '<mxfile>STOLEN</mxfile>' },
      'https://evil.example.com',
    );

    expect(postSpy).not.toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
  });
});

