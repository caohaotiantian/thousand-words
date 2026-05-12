// Phase 6 T6.3 — DrawioFrame exportSvg imperative-ref API.
// Pattern: `forwardRef` + `useImperativeHandle` exposes
// `exportSvg(xml): Promise<string>` on the DrawioFrame handle. The host
// obtains the handle via `useRef<DrawioFrameHandle>` and awaits it on the
// Download SVG button. Keeps the postMessage protocol local to DrawioFrame
// (the host never touches `contentWindow`).

import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { createRef } from 'react';
import { DrawioFrame, type DrawioFrameHandle } from './DrawioFrame';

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
  vi.restoreAllMocks();
});

describe('DrawioFrame.exportSvg (T6.3)', () => {
  it("posts {action:'export', format:'xmlsvg', xml} and resolves the promise on the matching iframe reply", async () => {
    const ref = createRef<DrawioFrameHandle>();
    const { container } = render(
      <DrawioFrame ref={ref} xml="<mxfile/>" onSave={() => {}} />,
    );
    const iframe = getIframe(container);
    const cw = iframe.contentWindow;
    if (cw === null) throw new Error('iframe.contentWindow is null in jsdom');
    const postSpy = vi.spyOn(cw, 'postMessage');

    if (ref.current === null) throw new Error('DrawioFrame handle was not attached');
    const xmlToExport = '<mxfile><diagram>EXPORT</diagram></mxfile>';
    const pending = ref.current.exportSvg(xmlToExport);

    expect(postSpy).toHaveBeenCalledTimes(1);
    const [payload] = postSpy.mock.calls[0] as [unknown, string];
    const decoded =
      typeof payload === 'string' ? (JSON.parse(payload) as unknown) : payload;
    expect(decoded).toEqual({
      action: 'export',
      format: 'xmlsvg',
      xml: xmlToExport,
    });

    const dataUrl = 'data:image/svg+xml;base64,PHN2Zy8+';
    dispatchMessage({ event: 'export', format: 'xmlsvg', data: dataUrl });

    await expect(pending).resolves.toBe(dataUrl);
  });
});
