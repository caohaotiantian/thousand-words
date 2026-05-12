'use client';

import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  type ForwardedRef,
  type ReactElement,
} from 'react';

// DrawioFrame — embeds the vendored draw.io editor and speaks the JSON
// postMessage protocol from design §K2 Table T2.
//
// The webapp is served same-origin from /drawio/ (vendored at npm install
// time by tools/install-drawio.mjs). Inbound `message` events are filtered
// by `event.origin === window.location.origin`; outbound postMessages use
// the same origin as `targetOrigin`. This means no third-party trust
// boundary at runtime (R1/R12 mitigations are stronger than the hosted
// design originally assumed).
//
// `exportSvg` is exposed via forwardRef + useImperativeHandle: the host
// obtains a handle, calls `handle.exportSvg(xml)`, and receives a Promise
// that resolves when the iframe replies with the SVG data URL.

export const EMBED_URL = '/drawio/index.html?embed=1&proto=json';
const INIT_TIMEOUT_MS = 10_000;

function getOrigin(): string {
  // Safe under jsdom and the browser; SSR returns the empty string which
  // makes postMessage / origin comparisons no-op until hydration.
  return typeof window === 'undefined' ? '' : window.location.origin;
}

export interface DrawioFrameProps {
  /** Full `<mxfile>` document to load into the editor on `init`. */
  xml: string;
  /** Invoked on both `save` and `autosave` events (T2 — both emit XML). */
  onSave: (xml: string) => void;
  /** Invoked once if `init` does not arrive within 10s (R1 fallback). */
  onTimeout?: () => void;
}

export interface DrawioFrameHandle {
  /** Round-trip an `export` request; resolves with the SVG data URL. */
  exportSvg(xml: string): Promise<string>;
}

interface InitMsg {
  event: 'init';
}
interface LoadAckMsg {
  event: 'load';
}
interface SaveMsg {
  event: 'save' | 'autosave';
  xml: string;
}
interface ExportReplyMsg {
  event: 'export';
  format: 'xmlsvg';
  data: string;
}
type InboundMsg = InitMsg | LoadAckMsg | SaveMsg | ExportReplyMsg;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

function parseInbound(raw: unknown): InboundMsg | null {
  // The hosted iframe sends JSON strings; tests dispatch object payloads.
  // Accept both forms — the MessageEvent.data is `unknown` at the boundary.
  let data: unknown = raw;
  if (typeof data === 'string') {
    try {
      data = JSON.parse(data) as unknown;
    } catch {
      return null;
    }
  }
  if (!isRecord(data)) return null;
  const event = data.event;
  if (event === 'init') return { event: 'init' };
  if (event === 'load') return { event: 'load' };
  if (event === 'save' || event === 'autosave') {
    if (typeof data.xml !== 'string') return null;
    return { event, xml: data.xml };
  }
  if (event === 'export') {
    if (data.format !== 'xmlsvg') return null;
    if (typeof data.data !== 'string') return null;
    return { event: 'export', format: 'xmlsvg', data: data.data };
  }
  return null;
}

function DrawioFrameImpl(
  { xml, onSave, onTimeout }: DrawioFrameProps,
  ref: ForwardedRef<DrawioFrameHandle>,
): ReactElement {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const xmlRef = useRef(xml);
  xmlRef.current = xml;
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  const onTimeoutRef = useRef(onTimeout);
  onTimeoutRef.current = onTimeout;

  // Resolvers for in-flight `exportSvg` calls. Each call pushes a resolver;
  // each `event: 'export'` reply pops the oldest and resolves it.
  const exportResolversRef = useRef<Array<(dataUrl: string) => void>>([]);

  function postToIframe(message: unknown): void {
    const cw = iframeRef.current?.contentWindow;
    if (!cw) return;
    cw.postMessage(JSON.stringify(message), getOrigin());
  }

  useImperativeHandle(
    ref,
    (): DrawioFrameHandle => ({
      exportSvg(xmlToExport: string): Promise<string> {
        return new Promise<string>((resolve) => {
          exportResolversRef.current.push(resolve);
          postToIframe({ action: 'export', format: 'xmlsvg', xml: xmlToExport });
        });
      },
    }),
    [],
  );

  useEffect(() => {
    const timeoutId = window.setTimeout(() => {
      onTimeoutRef.current?.();
    }, INIT_TIMEOUT_MS);

    const expectedOrigin = getOrigin();
    function handler(event: MessageEvent): void {
      if (event.origin !== expectedOrigin) return;
      const msg = parseInbound(event.data);
      if (msg === null) return;
      switch (msg.event) {
        case 'init':
          postToIframe({ action: 'load', xml: xmlRef.current, autosave: 1 });
          return;
        case 'load':
          window.clearTimeout(timeoutId);
          return;
        case 'save':
        case 'autosave':
          onSaveRef.current(msg.xml);
          return;
        case 'export': {
          const resolve = exportResolversRef.current.shift();
          resolve?.(msg.data);
          return;
        }
      }
    }

    window.addEventListener('message', handler);
    return () => {
      window.removeEventListener('message', handler);
      window.clearTimeout(timeoutId);
    };
  }, []);

  return (
    <iframe
      ref={iframeRef}
      data-testid="drawio-frame"
      src={EMBED_URL}
      title="draw.io editor"
    />
  );
}

export const DrawioFrame = forwardRef<DrawioFrameHandle, DrawioFrameProps>(
  DrawioFrameImpl,
);
DrawioFrame.displayName = 'DrawioFrame';
