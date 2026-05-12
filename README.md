# thousand-words

A web app that turns a natural-language prompt plus reference documents into
an editable architecture diagram, with Mermaid + SVG export.

The AI picks the most appropriate Mermaid diagram type for your request:

- **Graph-like types** (flowchart, sequence, class, state, ER, the five C4
  variants, mindmap, gitGraph, block-beta, architecture-beta) open in an
  embedded draw.io canvas for full drag-and-drop editing.
- **Chart-like types** (pie, sankey, gantt, xychart, quadrantChart, journey,
  timeline, radar, packet, requirement, kanban) open in a Mermaid code
  editor with a live SVG preview.

Either path can export the result as `.svg` or `.mmd`.

## Running

```
npm install
npm run dev
# open http://localhost:3000
```

On first visit the app asks for an AI provider. Supply either:

- **Anthropic-style**: base URL (default `https://api.anthropic.com`), an
  `x-api-key`, and a model name (e.g. `claude-sonnet-4-6`).
- **OpenAI-style**: base URL (default `https://api.openai.com`), a Bearer
  API key, and a model name.

The browser calls the configured endpoint directly. There is no server-side
AI proxy.

## Trust model — please read

**Your API key is stored in your browser's `localStorage` in plaintext.** The
app makes no attempt to encrypt it. Two practical consequences:

1. Any browser extension that can read your origin's `localStorage` can read
   the key. Treat the browser the way you would treat any other place you
   paste an API key.
2. Cross-site scripting (XSS) on this origin would also exfiltrate the key.
   The app ships a strict Content Security Policy (`script-src 'self'`;
   `connect-src` restricted to your provider; `frame-src` restricted to
   `embed.diagrams.net`; no inline scripts; no `dangerouslySetInnerHTML`)
   to minimize this risk, but no defense is perfect.

If either trade-off is unacceptable for your context, rotate the key after
each session, or run the app on a host where only you have shell access.

## What gets persisted

Everything stays in your browser's `localStorage` under two keys:

- `tw:config` — provider, base URL, key, model.
- `tw:current` — your last prompt, reference docs (as extracted text),
  generated Mermaid, draw.io XML, filename. Autosaved on a 350ms debounce as
  you type, and immediately on every successful AI call or draw.io save.

No backend storage. Clearing site data wipes everything.

## How the AI gets context

- **File uploads**: `.pdf`, `.md`, `.txt`. PDFs are parsed entirely in the
  browser via `pdfjs-dist` — the file never leaves your machine.
- **Pasted text**: handed to the AI verbatim.
- **URLs**: fetched via `/api/fetch-url` (a Next.js route on the same
  origin; bypasses browser CORS). The route extracts visible text from HTML
  responses, pretty-prints JSON, and passes Markdown/plain text through
  unchanged. Capped at 50,000 characters per URL.

## Project layout

```
app/                          # Next.js App Router (page + API routes)
  page.tsx                    # main UI (composes everything in §6 Phase 9)
  api/fetch-url/route.ts      # server-side URL extractor
components/
  ProviderConfig.tsx          # AI provider dialog
  RefInput.tsx                # reference docs panel
  Router.tsx                  # canvas-vs-code dispatch
  DrawioFrame.tsx             # iframe + postMessage handshake
  CodeFallback.tsx            # Mermaid code editor + live preview
  Filename.tsx                # download filename input
  NotesPanel.tsx              # conversion-notes panel
lib/
  ai/                         # Anthropic + OpenAI clients
  refs/pdf.ts                 # client-side PDF text extraction
  converters/                 # per-type Mermaid ↔ draw.io converters
    canonical.ts              # round-trip canonicalizer
    flowchart/ sequenceDiagram/ classDiagram/ stateDiagram/
    erDiagram/ c4/ mindmap/ gitGraph/ block-beta/ architecture-beta/
    registry.ts               # DiagramType union + getConverter
  store.ts                    # localStorage schema + debounced autosave
  router.ts                   # chooseEditor(type, registry)
  svg.ts                      # SVG/Mermaid download helpers
  csp.ts                      # production CSP header
public/
  icons/                      # architecture-beta icon set
  pdf-worker/                 # pdfjs worker asset (same-origin)
docs/
  design/thousand-words.md    # L1 design document
  implementation/thousand-words.md  # L2 implementation document
```

## Development

```
npm run dev       # start dev server on :3000
npm test          # vitest watch mode
npm test -- --run # vitest run-once (CI)
npm run lint
npm run typecheck
npm run build     # production build
```

Tests are co-located: `lib/store.ts` ↔ `lib/store.test.ts`. The full suite
(237 tests across 43 files at v1) must stay green at every commit.

## Architecture notes

- **AI provider abstraction**: two literal request shapes
  (`callAnthropic`, `callOpenAI`), dispatched by a single switch. No
  third-party multi-provider library — `lib/ai/anthropic.ts` and
  `lib/ai/openai.ts` are ~80 lines each.
- **Converter contract**: `mermaidToDrawio(text) → {xml, notes[]}` and
  `drawioToMermaid(xml, type) → {text, notes[]}`. Each type has its own
  folder; new types are added by exporting `SUPPORTED_TYPES` + `CONVERTER`
  and listing the folder in `lib/converters/registry.ts`.
- **Round-trip invariant**: every converter has a fixture set asserting
  `canonicalize(d2m(m2d(x))) === canonicalize(x)`. The canonicalizer in
  `lib/converters/canonical.ts` dispatches per-type. See
  `docs/design/thousand-words.md` §A6 for the algorithm.
- **draw.io is hosted, not self-hosted**. The app loads
  `https://embed.diagrams.net/?embed=1&proto=json` in an iframe and
  drives it via `postMessage`. If the embed origin is unreachable the
  app falls back to the code editor (R1 mitigation).

## Limitations

- Safari is best-effort, not validated.
- PDFs without an extractable text layer (image-only scans) cannot be used
  as references; the app surfaces a clear error. No OCR pipeline.
- Some Mermaid constructs are explicit documented limitations (recorded in
  the conversion-notes panel rather than rendered as canvas elements):
  - `gitGraph`: `cherry-pick`, `checkout` to undeclared branches,
    orientation directives.
  - `stateDiagram`: activation rectangles.
  - `architecture-beta`: icons outside `lib/converters/architecture-beta/icons.ts`
    fall back to generic rectangles.
