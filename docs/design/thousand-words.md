# Design: thousand-words

Slug: `thousand-words`
Status: closed
Closing-commit: pending-final-commit
Closed-on: 2026-05-12
Deferred: none
Owner: caohaotiantian@gmail.com
Created: 2026-05-12
Updated: 2026-05-12 (closeout)

> **Naming**: this document uses "draw.io" consistently to refer to the
> diagrams.net editor. The hosted iframe URL `embed.diagrams.net` and the
> XML namespace `mxGraphModel` retain their literal names — they are
> identifiers, not the product name.

## 1. Background and Purpose

Engineers and product leads regularly translate fuzzy ideas plus reference
material (RFCs, PRDs, READMEs, vendor pages) into shareable architecture
diagrams. The status quo is: describe the system in ChatGPT, copy Mermaid
into a viewer, then hand-redraw in draw.io for the polish your team expects.
The handoffs lose information, force re-keying, and discourage iteration.

**Goal**: a single web app where the user pastes a prompt and references,
the AI emits an initial diagram, the user touches it up in a real draw.io
canvas (for graph-like Mermaid types) or a Mermaid code editor (for
chart-like types — see Glossary), and exports either SVG (for slides/docs)
or Mermaid text (for source control and future re-generation).

**If we do not do this**: users keep round-tripping between three tools,
re-typing labels, and producing inconsistent diagram styles across teams.

## 2. Deliverables

- [x] D1. Next.js 15 (App Router) + TypeScript web app, runnable via
      `npm run dev`.
- [x] D2. Input panel: prompt textarea, file upload (`.pdf`, `.md`, `.txt`),
      paste textarea, URL list (one URL per line). Reference docs are
      extracted to text before AI invocation.
- [x] D3. Provider config UI: store one of `{anthropic, openai}` style
      endpoint config in browser localStorage (base URL, API key, model
      name). No server-side storage of keys.
- [x] D4. AI client that POSTs to the configured provider from the browser
      (literal request/response shapes pinned in K4), parses the response,
      and returns the Mermaid text plus the AI-chosen diagram type.
- [x] D5. Mermaid → draw.io XML converter, one module per **graph-like**
      Mermaid type listed in §K3 table T1. Each module exports
      `mermaidToDrawio(text: string): { xml: string; notes: string[] }`.
- [x] D6. Embedded draw.io editor at `https://embed.diagrams.net`, loaded
      via iframe with the `proto=json` postMessage protocol. App drives
      `load`, `merge`, `save`, `export` actions (event vocabulary fully
      pinned in K2 table T2).
- [x] D7. draw.io XML → Mermaid converter, paired with each D5 module.
      Exports `drawioToMermaid(xml: string, type: DiagramType):
      { text: string; notes: string[] }`. `DiagramType` is the union
      defined in D17's registry module; chart-like types passed here
      are a programming error (callers route via `chooseEditor`).
- [x] D8. Export actions:
      - "Download SVG" → for graph-like types when the draw.io iframe
        is healthy, triggers draw.io `export {format: 'xmlsvg'}`. For
        chart-like types AND for graph-like types in the R1 fallback
        state (iframe unavailable), renders the current Mermaid text
        via the `mermaid` npm package and downloads the rendered SVG.
      - "Download Mermaid" → for graph-like types in canvas mode,
        runs the D7 converter on the latest drawio XML; for chart-like
        types and R1 fallback state, downloads the current
        code-editor text.
      - Filename uses user-entered slug with timestamp default
        `tw-YYYYMMDD-HHmm` (see §K8).
- [x] D9. Chart-like fallback editor: when the AI returns a chart-like
      Mermaid type (table T1 column 2), hide the draw.io iframe and show a
      Mermaid code editor on the left + live SVG preview on the right
      (rendered via `mermaid` npm package). SVG export still works via the
      mermaid-render path; Mermaid export is the same text.
- [x] D10. localStorage persistence with debounced autosave: write
      `tw:current` on every input change (350ms debounce) and on every
      draw.io `save`/`autosave` event. Schema versioned with `__v: 1`.
      See K6.
- [x] D11. `/api/fetch-url` Next.js route that fetches a URL
      server-side and extracts text per the content-type dispatch
      policy in §K5b, returns `{ url, title, text }`. Used to bypass
      browser CORS.
- [x] D12. Unit + component tests under vitest meeting acceptance
      thresholds in §7.
- [x] D13. `README.md` with run instructions and the trust-model note
      about API-key storage in localStorage.
- [x] D14. Conversion-notes panel: each converter run produces a
      `notes: string[]` of unsupported constructs / fallbacks. The UI
      surfaces these in a collapsible panel above the export buttons.
- [x] D15. `architecture-beta` static icon set: bundle the exact icons
      enumerated by `lib/converters/architecture-beta/icons.ts` (≤30
      SVG assets) under `public/icons/`. The enumerated set must cover
      every icon used in the A5 architecture-beta fixtures plus the
      common-vendor names listed in Mermaid's `architecture-beta`
      examples (`server`, `database`, `disk`, `cloud`, `internet`).
      Unknown icon names fall back to a generic rectangle and emit a
      `notes[]` entry.
- [x] D16. Production CSP headers configured in `next.config.ts` via
      the `headers()` async export: `script-src 'self'`,
      `worker-src 'self' blob:`, `frame-src https://embed.diagrams.net`,
      `connect-src 'self' https://api.anthropic.com https://api.openai.com
      *.anthropic.com *.openai.com` plus any user-configured
      `baseUrl` allowed at runtime via a `meta http-equiv` injection
      from the page when the config is loaded.
- [x] D17. Converter registry `lib/converters/registry.ts` exporting:
      - `DiagramType` — the discriminated union of all Mermaid type
        tokens listed in K3 Table T1.
      - `Converter` — type alias `{ mermaidToDrawio: (text: string)
        => { xml: string; notes: string[] }; drawioToMermaid:
        (xml: string, type: DiagramType) => { text: string;
        notes: string[] }; }`.
      - `ConverterRegistry` — interface
        `{ implemented: Set<DiagramType>;
           getConverter(type: DiagramType): Converter; }`.
        The `getConverter` member is part of the interface so
        tests can inject a fixture registry with stub converters
        via a single object.
      - `isConverterImplemented(type: DiagramType, reg?: ConverterRegistry): boolean`
        — uses the default registry when `reg` is omitted.
      - `const DEFAULT_REGISTRY: ConverterRegistry` — the source of
        truth, updated as each per-type converter Phase lands.
      - Each per-type converter folder
        `lib/converters/<folder>/index.ts` exports
        `SUPPORTED_TYPES: ReadonlyArray<DiagramType>` and
        `CONVERTER: Converter`. The registry's directory-walk
        (used by A14) imports these from every subfolder of
        `lib/converters/` and aggregates `SUPPORTED_TYPES` into
        the comparison set, so one folder can register multiple
        types (e.g. the `c4/` folder exports all five C4 tokens).

## 3. Scope Boundary (explicit non-goals for v1)

- ❌ User accounts / multi-user sync / cloud-hosted diagrams.
- ❌ Real-time collaboration on a single diagram.
- ❌ i18n: UI strings English only (anchored to CLAUDE.md language policy).
- ❌ Mobile-specific layout. Desktop browser only.
- ❌ Server-side AI proxying. The browser calls the user's configured
      provider directly. We do not relay or log AI traffic.
- ❌ PDF OCR. If the PDF has no extractable text layer, surface a
      "no extractable text" message and ask the user to paste content.
- ❌ Diagram version history beyond the single most-recent `tw:current`.
      (Phase boundary, not a permanent stance.)
- ❌ Custom draw.io plugins / themes / shape libraries beyond the
      built-in `general`/`uml`/`er`/`mockup`/`c4` shape sets. The `c4`
      stencil is enabled for C4 Mermaid types (user-ratified
      2026-05-12).
- ❌ Streaming AI responses. Single request/response per generation.
- ❌ Cost dashboards, usage analytics, telemetry.
- ❌ Draw.io canvas editing for chart-like Mermaid types (pie, sankey,
      gantt, xychart-beta, quadrantChart, journey, timeline, radar,
      packet-beta, requirementDiagram, kanban). These are charts, not
      graphs — no canvas has a meaningful drag-edit surface for them. They
      use the D9 code-editor fallback.
- ❌ `gitGraph` advanced constructs in v1 converters: `cherry-pick`,
      `checkout`, orientation directives. These are accepted by the
      Mermaid parser and surface as `notes[]` warnings during
      conversion; the constructs are dropped from the drawio
      representation. Documented limitation.
- ❌ Safari validation. Best-effort only; not asserted by A1-A12.

## 4. Key Design Decisions

### K1. Framework: Next.js 15 App Router

- **Problem**: We need a server route for `/api/fetch-url` (CORS bypass)
  and a heavy client for the iframe + draw.io interaction. We want a
  single deployable artifact.
- **Options**:
  - (a) **Next.js 15 App Router** — single project, file-based API
    routes, standard React 19, easy Node deployment.
  - (b) Vite SPA + separate Express service — two processes in dev (extra
    overhead), two deploy artifacts. Could also serve via a serverless
    function (Cloudflare Worker / Vercel function), still two
    deployables.
  - (c) Vite SPA only with public CORS proxy — opaque third-party
    dependency, broken for many sites.
- **Choice**: **(a)**. Single project keeps the codebase small and
  collocates the URL-fetch route with the UI that calls it. (b) is
  rejected on the two-deploy-artifacts ground (extra ops surface for a
  small app). (c) is rejected because public CORS proxies introduce a
  reliability and security dependency we can avoid.

### K2. draw.io integration: hosted iframe with JSON proto

- **Problem**: We need draw.io's full editor.
- **Options**:
  - (a) **Embed `https://embed.diagrams.net/?embed=1&proto=json&...`**
    via iframe; postMessage. Official, documented at
    <https://www.drawio.com/doc/faq/embed-mode>.
  - (b) Self-host the draw.io web app from source. Adds Maven/Java
    build chain.
  - (c) `drawio-integration` npm package — not actively maintained for
    App Router.
- **Choice**: **(a)**. Recommended by draw.io's own docs; no build step.
  (b) rejected on operational complexity; offline is not a v1 goal. (c)
  rejected as unmaintained for our stack.
- **Trade-off accepted**: dependence on `embed.diagrams.net`. Risk R1.

**Table T2 — postMessage event contract (proto=json)**

All messages are `JSON.stringify`'d objects sent via `window.postMessage`.

| Direction | Event (`action`) | Body shape (other keys) | When sent |
|---|---|---|---|
| iframe → host | `{event: 'init'}` | none | iframe is ready; host responds with `load` |
| host → iframe | `{action: 'load', xml: string, autosave: 1}` | `xml` is the full `<mxfile>` document, NOT the bare `<mxGraphModel>` | after `init`, every new generation, every "open in editor" |
| iframe → host | `{event: 'save', xml: string}` | full `<mxfile>` | user clicks Save inside the editor |
| iframe → host | `{event: 'autosave', xml: string}` | full `<mxfile>` | user pauses editing (built-in debounce) |
| host → iframe | `{action: 'export', format: 'xmlsvg', xml: string}` | response comes back as `{event: 'export', format: 'xmlsvg', data: string}` where `data` is a `data:image/svg+xml;base64,...` URI | "Download SVG" button |
| iframe → host | `{event: 'export', format: 'xmlsvg', data: string}` | as above | reply to host's `export` |
| iframe → host | `{event: 'exit'}` | none | ignored by host in v1 |
| iframe → host | `{event: 'load'}` | (no body fields beyond `event`) | iframe acks completion of host's `load` action; host marks "editor ready" |

App listens on `window.message` events with
`event.origin === 'https://embed.diagrams.net'` (the literal hosted
origin used by `EMBED_URL`) and dispatches by `event.data.event`. The
`EMBED_URL` constant is the only embed origin used; `viewer.diagrams.net`
and `app.diagrams.net` are not whitelisted.

Iframe load timeout: 10s for the `init` event. On timeout, surface a
"draw.io editor failed to load" banner with a "switch to code editor"
button (R1 mitigation, in-scope deliverable).

### K3. Mermaid type strategy: full graph-like coverage + chart-like code fallback

- **Problem**: User wants every Mermaid type usable. Mermaid spans two
  families: graph-like (nodes + edges, mappable to draw.io shapes) and
  chart-like (axes, percentages, time scales — no editable equivalent in
  draw.io).
- **Options**:
  - (a) Restrict v1 to flowchart only. Violates user intent.
  - (b) Build converters for all graph-like Mermaid types; use code-mode
    fallback only for chart-like (which have no canvas to fall back to
    anyway). Largest scope of the realistic options; honors user intent.
  - (c) Build converters for flowchart + sequence + class only; code
    mode for everything else (including graph-like state/ER/C4).
    Smaller scope but leaves common graph-like types (state, ER, C4,
    mindmap) un-canvas-editable.
  - (d) No canvas at all; code editor for everything. Drops the
    user-requested draw.io integration.
- **Choice**: **(b)**. The user explicitly chose this in the round-1
  clarification (2026-05-12) and re-ratified in round-2 with the
  multi-week timeline cost disclosed (2026-05-12). (a) rejected —
  contradicts user requirement. (c) rejected — leaves common graph
  types stranded. (d) rejected — drops the draw.io requirement.
- **Trade-offs accepted**:
  - Chart-like types lose canvas editing — property of the data, not
    a missing feature.
  - Full v1 timeline is multi-week and the implementation document
    declares the per-type Phase order. The v1 release ships when
    every type in T1 has both A5 and A6 fixtures green; until then,
    types whose converters are not yet implemented fall back to the
    code-editor path automatically (D9, unknown-type rule, dispatched
    via the registry in D17).
  - Beta Mermaid grammar (`block-beta`, `architecture-beta`,
    `sankey-beta`, `xychart-beta`, `packet-beta`) is pinned against
    the Mermaid version declared in §5; upgrade-driven breakage is
    accepted risk R10.

**Table T1 — Mermaid type routing**

| Mermaid type (first-line token) | Family | Editor in v1 |
|---|---|---|
| `flowchart` / `graph` | graph-like | draw.io canvas |
| `sequenceDiagram` | graph-like | draw.io canvas |
| `classDiagram` | graph-like | draw.io canvas |
| `stateDiagram` / `stateDiagram-v2` | graph-like | draw.io canvas |
| `erDiagram` | graph-like | draw.io canvas |
| `C4Context` / `C4Container` / `C4Component` / `C4Dynamic` / `C4Deployment` | graph-like | draw.io canvas |
| `mindmap` | graph-like | draw.io canvas |
| `gitGraph` | graph-like | draw.io canvas |
| `block-beta` | graph-like | draw.io canvas |
| `architecture-beta` | graph-like | draw.io canvas |
| `pie` | chart-like | code editor |
| `sankey-beta` / `sankey` | chart-like | code editor |
| `xychart-beta` | chart-like | code editor |
| `quadrantChart` | chart-like | code editor |
| `gantt` | chart-like | code editor |
| `journey` | chart-like | code editor |
| `timeline` | chart-like | code editor |
| `radar` | chart-like | code editor |
| `packet-beta` | chart-like | code editor |
| `requirementDiagram` | chart-like | code editor |
| `kanban` | chart-like | code editor |

Unknown / unrecognized first-line tokens default to the **code editor**
path (D9) so we never crash on a new Mermaid type. Types from T1
column "draw.io canvas" whose converter modules are not yet
implemented (during phased rollout) ALSO route to D9 — the routing
function `chooseEditor(type: DiagramType, registry: ConverterRegistry):
'canvas' | 'code'` (in `lib/router.ts`) takes the registry as an
explicit parameter so tests can inject fixture registries.

`stateDiagram` (v1 syntax) is accepted by the converter and
auto-upgraded to `stateDiagram-v2` internally (user-ratified
2026-05-12); the upgrade is a no-op in terms of supported features
because v2 is a strict superset.

### K3a. Per-type draw.io shape mapping (graph-like family)

Each converter targets a specific draw.io shape vocabulary so an
implementer can start without further design work.

| Mermaid type | draw.io shape style (Mermaid → draw.io) | Notes |
|---|---|---|
| `flowchart` / `graph` | rectangle `rounded=0`, ellipse, rhombus, hexagon, parallelogram from the `general` library; edges as `endArrow=classic` or `dashed=1`; subgraphs as `swimlane` containers | Direction `TD/LR/BT/RL` becomes a layout hint stored in the diagram comment; initial `mxGeometry` positions are computed by a deterministic grid layout within the synchronous `Converter.mermaidToDrawio` contract. drawio re-lays out interactively after load if the user prefers. (Layout fidelity is not asserted by A5 or A6.) |
| `sequenceDiagram` | `umlLifeline` from `uml` library for participants; `endArrow=classic`/`endArrow=open`/`dashed=1` for sync/async; vertical Y position encodes message order | Self-messages encoded as edge with same source/target and `entryX/exitX` offsets |
| `classDiagram` | `umlClass` from `uml` library with `members` populated; relations as `<|--` → `endArrow=block`, `*--` → `endArrow=diamondThin;endFill=1`, `o--` → `endArrow=diamondThin;endFill=0` (the decorated end sits at the edge target per converter convention, so `endFill` is the fill toggle, not `startFill`) | Generics rendered as part of class name string |
| `stateDiagram-v2` | `umlState` from `uml` library; initial/final states as `start1`/`end1`; composite states as `swimlane` containers | Choice nodes as `mxgraph.flowchart.decision` |
| `erDiagram` | `entityRelation` shapes from `er` library; relationships as edges with cardinality labels at endpoints | Attributes packed into the entity's `value` as multiline text |
| `C4Context` / `C4Container` / `C4Component` / `C4Dynamic` / `C4Deployment` | `mxgraph.c4.person`, `mxgraph.c4.softwareSystem`, `mxgraph.c4.container`, `mxgraph.c4.component` from the `c4` library; relations as labelled directed edges | System boundaries as `swimlane` containers with `c4` styling |
| `mindmap` | rectangles with `rounded=1` from `general`; central root + radial children; layout via simple radial pass on first conversion | Tree structure encoded as parent-child cell relations; round-trip preserves indent depth via cell parent chain |
| `gitGraph` | rectangles for commits, swimlane for each branch, edges for parent-commit and merge relations; commit ID in `value`, branch name in parent swimlane title | Round-trip: branch order preserved by swimlane order, commit order preserved by Y coordinate within swimlane |
| `block-beta` | rectangles with `rounded=0`; nested blocks as containers; column count from Mermaid `columns N` directive maps to grid layout | Beta grammar pinned against §5 Mermaid version |
| `architecture-beta` | rectangles with icon overlay (`shape=image;image=...`) from a static icon set bundled under `public/icons/`; groups as containers | Beta grammar pinned against §5 Mermaid version; icon set limited to the names enumerated in `lib/converters/architecture-beta/icons.ts` |

For draw.io → Mermaid, each converter inspects the `style` string and
the cell hierarchy to recover the Mermaid type-specific constructs.
Unsupported shapes (e.g., user pasted a custom shape from outside the
listed libraries) are recorded in the `notes[]` array and rendered in
Mermaid as a plain rectangle node with the original label.

### K4. AI provider abstraction: two literal request shapes

- **Problem**: User wants a configurable provider in either
  Anthropic-style or OpenAI-style.
- **Options**:
  - (a) **Two explicit code paths** with a discriminated union on
    `provider`.
  - (b) Third-party multi-provider library (Vercel AI SDK,
    langchain-js).
  - (c) Internal abstraction layer.
- **Choice**: **(a)**. Surface area is two POSTs; abstraction is
  premature. (b) rejected for added opinions and dependency weight.
  (c) rejected as single-use indirection.

**Anthropic-style request (literal)**:

```
POST {baseUrl || 'https://api.anthropic.com'}/v1/messages
Headers:
  content-type: application/json
  x-api-key: {apiKey}
  anthropic-version: 2023-06-01
  anthropic-dangerous-direct-browser-access: true
Body:
  {
    "model": "{model}",
    "max_tokens": AI_MAX_TOKENS,
    "system": "<SYSTEM_PROMPT — see §K7>",
    "messages": [
      { "role": "user", "content": "<USER_PROMPT + REFS>" }
    ]
  }
Response 200 success: body.content[0].text + body.stop_reason
Response 200 error envelope: body.type === 'error' → throw ProviderError(body.error.type, body.error.message)
Response 200 truncated: body.stop_reason === 'max_tokens' → throw TruncationError (no retry; see K7a)
Response 4xx/5xx: body.error.message present → throw ProviderError
```

**OpenAI-style request (literal)**:

```
POST {baseUrl || 'https://api.openai.com'}/v1/chat/completions
Headers:
  content-type: application/json
  authorization: Bearer {apiKey}
Body:
  {
    "model": "{model}",
    "max_tokens": AI_MAX_TOKENS,
    "messages": [
      { "role": "system", "content": "<SYSTEM_PROMPT>" },
      { "role": "user", "content": "<USER_PROMPT + REFS>" }
    ]
  }
Response 200 success: body.choices[0].message.content + body.choices[0].finish_reason
Response 200 truncated: finish_reason === 'length' → throw TruncationError
Response 200 content-filtered: finish_reason === 'content_filter' → throw ProviderError('content_filter', '...')
Response 4xx/5xx: body.error.message present → throw ProviderError
```

The two body shapes are encoded as two separate functions in
`lib/ai/anthropic.ts` and `lib/ai/openai.ts`, dispatched by a single
switch in `lib/ai/client.ts`.

### K5a. PDF text extraction: client-side `pdfjs-dist`

- **Problem**: PDFs must become text before reaching the AI.
- **Options**:
  - (a) **`pdfjs-dist` in browser**, lazy-loaded chunk. Keeps user
    documents off our server.
  - (b) Server-side via `pdf-parse`. Requires upload; adds attack
    surface.
- **Choice**: **(a)**. Privacy + avoids upload pipeline. (b) rejected.

### K5b. URL fetching and HTML→text policy: server-side route

- **Problem**: Browser cannot fetch arbitrary URLs (CORS); we must
  resolve to clean text for the AI.
- **Options**:
  - (a) **Server-side `/api/fetch-url`** with deterministic HTML
    stripping.
  - (b) Browser fetch — broken by CORS for most third-party sites.
- **Choice**: **(a)**.
- **HTML stripping policy (pinned)**:
  1. Inspect upstream `Content-Type` header. Branch:
     - `text/html` OR `application/xhtml+xml` → run the HTML
       stripper below (user-ratified 2026-05-12).
     - `text/plain` / `text/markdown` → return raw body text
       (capped at 50k).
     - `application/json` → return `JSON.stringify(JSON.parse(body), null, 2)`
       (pretty-printed; capped at 50k chars; truncation marker
       appended if cap hit, producing intentionally invalid JSON
       to make truncation obvious).
     - anything else (PDF, images, octet-stream) → respond 415
       `{error: 'unsupported content-type: <type>'}`.
  2. Parse with `node-html-parser` (pinned in §5).
  3. Drop `<script>`, `<style>`, `<noscript>`, `<svg>`, `<canvas>`,
     `<iframe>` subtrees entirely.
  4. Extract `<title>` as `title`.
  5. Concatenate visible text from the body, collapsing runs of
     whitespace to a single space and preserving paragraph breaks
     (double newline between block-level elements).
  6. Cap at 50,000 chars; truncate with `…[truncated]` marker.
- **Fetch timeout**: 10 seconds. Exceeded → 504
  `{error: 'upstream timeout'}`.
- **`Ref` for URL kind**: `name` field stores the original URL
  string; `text` stores extracted body. This preserves URL identity
  in `tw:current` after reload.

### K6. Persistence schema and write cadence

- **Problem**: Save in-progress state across page reloads with no
  backend.
- **Options**:
  - (a) **localStorage with debounced autosave**, three keys.
  - (b) sessionStorage — drops on tab close, defeats the purpose.
  - (c) IndexedDB — overkill; no large blobs.
- **Choice**: **(a)**. (b) and (c) rejected per above.
- **Keys (all JSON-encoded)**:
  - `tw:config` → `{ __v: 1, provider: 'anthropic'|'openai', baseUrl,
    apiKey, model }`
  - `tw:current` → `{ __v: 1, prompt, refs: Ref[], mermaid,
    drawioXml, diagramType, filename, updatedAt }`
  - `Ref` = `{ kind: 'file'|'paste'|'url', name, text }` — extracted
    text only.
- **Write cadence (user-confirmed, 2026-05-12)**:
  - Every input change to prompt / paste / URL list: debounce 350ms,
    then write `tw:current`.
  - File upload completion: write immediately after text extraction.
  - AI generation success: write immediately.
  - Draw.io `save` and `autosave` events: write immediately.
  - Filename field change: debounce 350ms, then write.
  - Provider config change (any field in `tw:config`): write
    immediately.
- **Read cadence**:
  - `loadConfig()` runs on `app/page.tsx` mount, before the iframe
    is rendered. Determines whether the provider config dialog
    auto-opens (no config = open).
  - `loadCurrent()` runs on `app/page.tsx` mount, after
    `loadConfig()`. The loaded `diagramType` plus
    `isConverterImplemented(diagramType)` decides whether the
    draw.io iframe or the code editor mounts. The iframe's `init`
    event triggers a `load` action carrying `drawioXml` from the
    loaded state.
  - **Reload-after-upgrade rule**: if `diagramType` is graph-like
    AND `isConverterImplemented(diagramType)` is now true AND
    `drawioXml` is null/empty (i.e. converter was not implemented
    when this state was last saved), re-run `mermaidToDrawio` on
    the stored `mermaid` text before mounting the iframe. On
    converter exception, fall through to D9 with the exception
    message recorded as a note in the conversion-notes panel.
  - **Chart-like reload rule**: on reload, if `diagramType` is
    chart-like, `drawioXml` is ignored entirely and the next save
    sets it to null.
- **Migration on `__v` mismatch**: `loadCurrent()`/`loadConfig()`
  returns `null` and emits `console.warn('tw:migration:
  incompatible schema v=…')`. v1 has no legacy data to migrate;
  future versions add migration logic in a separate design doc.
- **Trade-off**: API key in localStorage in plaintext. Documented in
  D13 README.

### K7. AI system prompt and retry budget

- **Problem**: LLMs may emit prose around code blocks; we need a
  parseable Mermaid block.
- **Choice**:
  - System prompt instructs the model to output **only** a fenced
    ```` ```mermaid ```` block; no prose before or after.
  - Parser extracts the first fenced block and reads the first
    non-empty line for the diagram type.
  - **Retry budget = 1** for parse failures only
    (user-confirmed, 2026-05-12). On parse failure, retry once
    with the full prior turn re-included so the model can see its
    own bad response:
    ```
    messages: [
      {role: 'user', content: '<original prompt>'},
      {role: 'assistant', content: '<bad response>'},
      {role: 'user', content:
        'Your previous response was not a valid fenced mermaid block.
         Reply with only a single fenced ```mermaid block, nothing
         else.'}
    ]
    ```
    For Anthropic the top-level `system` field is unchanged across
    both attempts; for OpenAI the system message stays as
    `messages[0]` and the assistant + corrective user turns are
    appended after it.
    After one failed retry, show the raw AI response to the user
    with an error banner.
- **Rejected alternatives**: structured-output mode — varies per
  provider. 0 retries — round-trips are expensive enough that 1
  cheap retry is worth it. 2+ retries — diminishing returns,
  multiplied cost.

### K7a. Truncation policy

- **Problem**: `stop_reason: 'max_tokens'` (Anthropic) or
  `finish_reason: 'length'` (OpenAI) means the response was cut off.
  Retrying with the same `max_tokens` produces the same outcome.
- **Choice (user-confirmed 2026-05-12)**: surface a user-visible
  error `"Diagram too complex for the configured model's output
  budget — simplify the prompt or use a model with larger output
  capacity."`. Do **not** auto-retry; do **not** consume the K7
  parse-retry budget. The truncated text is discarded.
- **`AI_MAX_TOKENS = 8192`** (from `lib/ai/constants.ts`) chosen as a
  v1 default to give graph-like Mermaid bodies headroom while
  staying within free-tier limits of common provider plans.
  Configurable per generation is out of scope for v1.
- **Known constraint**: if the user configures a model whose
  output cap is below `AI_MAX_TOKENS` (some self-hosted endpoints
  cap at 4096), the provider returns a 4xx (`max_tokens > limit`).
  The error message is surfaced as-is via the `ProviderError`
  HTTP-error path in A7; v1 does not auto-detect or negotiate
  the cap. No dedicated R-row — it is covered by the generic
  HTTP-error mitigation in A7.

### K8. Filename strategy

- **Problem**: Downloaded files need names.
- **Choice (user-confirmed, 2026-05-12)**: text input in the UI
  defaults to `tw-YYYYMMDD-HHmm` using the **user's local
  timezone** (user-ratified 2026-05-12; rationale: filenames are a
  user-facing identifier, not a reproducibility artifact).
  Sanitization strategy: **strip** any character outside
  `[A-Za-z0-9._-]`; also strip leading/trailing whitespace. If the
  fully-sanitized result is empty, restore the default
  `tw-YYYYMMDD-HHmm`. No alternative considered worth recording
  (fixed name conflicts with multiple downloads; timestamp-only
  loses semantic naming).

## 5. Dependencies and Assumptions

- Node.js ≥ 20 (Next.js 15 requirement).
- npm available locally.
- Browsers: Chromium-based and Firefox latest stable. Safari is
  best-effort and explicitly excluded from A1-A12 acceptance scope.
- External: `https://embed.diagrams.net` reachable. If blocked, the app
  surfaces the R1 banner and the user can use code-editor mode.
- External: the AI endpoint configured by the user returns CORS-permissive
  responses. True for Anthropic API (with
  `anthropic-dangerous-direct-browser-access: true`) and OpenAI API.
- Mermaid grammar reference: <https://mermaid.js.org/intro/syntax-reference.html>.
- draw.io embed protocol reference:
  <https://www.drawio.com/doc/faq/embed-mode>.
- `mermaid` npm package pinned to `~11.4.0` (patch upgrades allowed,
  minor upgrades require a converter-test re-run + this design's
  re-review). Beta Mermaid grammars are frozen against this version.
  Used for live-preview rendering in the code-editor path.
- `@mermaid-js/parser` npm package pinned to a release compatible
  with `mermaid ~11.4.0`. Used by the per-type converters (D5) to
  obtain typed ASTs from Mermaid text. The `mermaid` package's
  own `parse()` is validation-only; the converters depend on the
  separate parser package for AST traversal.
- `pdfjs-dist` npm package (`~4.0.x`) bundled with its worker as a
  same-origin asset under `public/pdf-worker/`. Worker URL passed to
  `pdfjsLib.GlobalWorkerOptions.workerSrc` at runtime.
- `node-html-parser` (`~6.x`) for D11 HTML stripping.
- Constant `AI_MAX_TOKENS = 8192` in `lib/ai/constants.ts`; K4 and
  K7a reference it by name (no duplicate literals).

## 6. Relationship with Existing Designs

No prior design document exists. Terminology anchors:

- `CLAUDE.md` in this repo for project-level vocabulary (load-bearing
  docs, common commands, language policy → English).
- Mermaid official docs for diagram-type names.
- draw.io official embed docs for postMessage protocol vocabulary
  (`action`, `event`, `xml`, `format`, `xmlsvg`).

This document anchors all future docs/design/*.md. No conflicts.

## 7. Acceptance Criteria

All criteria are mechanically verifiable (commands + exit codes / regex /
schema assertions).

- A1. `npm test -- --run` exits 0; vitest reports all declared suites
      passing. No `.skip` in shipped test files; any `.skip` added
      during development must be removed before its containing Phase
      closes, OR its line must be matched by the explicit allowlist
      under "Permitted skips" in the implementation doc.
- A2. `npm run typecheck` exits 0 (strict TypeScript; no `any` in new
      code outside vendor `.d.ts` shims).
- A3. `npm run lint` exits 0.
- A4. `npm run build` exits 0.
- A5. **Mermaid → draw.io converters (each graph-like type in T1)** —
      `lib/converters/<type>/m2d.test.ts` runs against fixtures in
      `lib/converters/<type>/__fixtures__/m2d/`. Per-type fixture set
      requirements:
      - `flowchart`: minimum 12 fixtures covering all node shapes
        (`[]`, `()`, `{}`, `(())`, `[/...\]`, `>...]`, `{{...}}`,
        `[(...)]`), all arrow types (`-->`, `---`, `-.->`, `==>`,
        `--text-->`, `==text==>`), `subgraph`/`end` blocks (≥2 nodes
        deep), `classDef`/`class`, multi-line node text with `<br/>`,
        edge labels containing spaces and pipes, comments (`%%`),
        all four directions (`TD`, `LR`, `BT`, `RL`).
      - `sequenceDiagram`: ≥8 fixtures — participants, actor, sync
        arrows (`->>`), async arrows (`-->>`), self-message, `note`,
        `loop`/`alt`/`opt` blocks, `activate`/`deactivate`.
      - `classDiagram`: ≥8 fixtures — class with members, visibility
        modifiers, generics, inheritance (`<|--`), composition (`*--`),
        aggregation (`o--`), association (`-->`), interface stereotype.
      - `stateDiagram-v2`: ≥6 fixtures — initial/final states,
        transitions with labels, composite states, choice nodes,
        fork/join.
      - `erDiagram`: ≥6 fixtures — entities with attributes, all
        relationship cardinalities (`||--o{`, `}|..|{`, etc.),
        attribute keys (PK/FK).
      - `C4Context` and one C4 variant: ≥4 fixtures — `Person`,
        `System`, `Container`, `Component`, `Rel`, `System_Boundary`.
      - `mindmap`: ≥4 fixtures — single root, indented branches,
        node shapes.
      - `gitGraph`: ≥4 fixtures covering the canonical
        happy-path constructs — commits, branches, merges, tags.
        Non-happy-path constructs (`cherry-pick`, `checkout`,
        orientation directives) are recorded in `notes[]` on
        conversion and are not asserted by A5; their treatment is
        a documented limitation in §3.
      - `block-beta`: ≥4 fixtures — columns, blocks-in-blocks,
        arrows between blocks.
      - `architecture-beta`: ≥4 fixtures — services, groups,
        connections, icons.
      Each fixture asserts the produced draw.io XML:
      (i) parses as well-formed XML;
      (ii) contains expected cell `id`/`vertex`/`edge`/`source`/`target`
        attributes;
      (iii) contains expected cell `value` text (after HTML decoding);
      (iv) preserves parent-child for nested groupings;
      (v) records any dropped constructs in the returned `notes[]`
        array (snapshot-matched).
- A6. **draw.io → Mermaid converters (each graph-like type)** —
      `lib/converters/<type>/d2m.test.ts` against `__fixtures__/d2m/`.
      For each fixture: round-trip Mermaid₀ → drawio → Mermaid₁ and
      assert `canonicalize(Mermaid₁) === canonicalize(Mermaid₀)`, where
      `canonicalize` is a single implementation in
      `lib/converters/canonical.ts`. The operations applied (the order
      below is the **effective** order; the implementation may
      interleave when needed for fixed-point convergence — see note):
      1. Strip leading/trailing whitespace from each line.
      2. Drop comment lines (`%%` prefix) and empty lines.
      3. Split chained edges (`A --> B --> C`) into single-pair lines
         so chain-vs-split forms canonicalize identically. The
         drawio round-trip emits a separate `<mxCell>` per edge, so
         the inverse never reproduces a chain; the normalizer
         collapses the two surface forms.
      4. For unordered constructs (`classDef` block ordering,
         `subgraph` member ordering where Mermaid syntax does not
         specify order) sort by stringified node id.
      5. Replace every node identifier with a stable id derived
         from the alphabetical order of FIRST occurrence
         (`A, B, C, …`). The same renaming applied consistently to
         both inputs preserves graph isomorphism without anchoring
         to original ids.
      6. Re-apply step 4 after step 5 (sort is unstable under
         remapping when sort-keys depend on identifiers).
      7. Return the joined string.
      Note: this is sort→remap→sort to ensure idempotence; a
      single-pass sort-then-remap can yield non-equal canonicals
      for graph-isomorphic inputs.
      Two Mermaid texts are equivalent iff their canonical forms
      are byte-equal. The implementation lives in `canonical.ts`
      and is itself tested by `canonical.test.ts` against hand-picked
      input pairs. Chart-like types do NOT need A6 round-trip — for
      them, "export" is the textarea content and the assertion is
      pass-through identity (`canonicalize(input) === canonicalize(input)`).
      **Coverage threshold**: every fixture from A5 has a
      corresponding round-trip test.
- A7. **AI client** — `lib/ai/*.test.ts` with `fetch` mocked:
      - **Anthropic happy path**: request asserts URL `…/v1/messages`,
        headers `x-api-key`, `anthropic-version: 2023-06-01`,
        `anthropic-dangerous-direct-browser-access: true`; body asserts
        `{model, max_tokens: AI_MAX_TOKENS, system, messages}` exact
        shape; response with
        `content[0].text = '```mermaid\\nflowchart TD\\nA-->B\\n```'`
        and `stop_reason: 'end_turn'` is parsed to
        `{mermaid: 'flowchart TD\\nA-->B', type: 'flowchart'}`.
      - **OpenAI happy path**: request asserts URL
        `…/v1/chat/completions`, header `authorization: Bearer …`,
        body shape; response parsing path
        `choices[0].message.content` + `finish_reason: 'stop'`
        works equivalently.
      - **Parse-failure retry (both providers)**: response without
        fenced block triggers exactly one follow-up POST. The retry
        payload includes the prior assistant turn AND the
        corrective user turn (asserted by inspecting the POST body's
        `messages` array length and the assistant `content`). If
        the second also fails, throws `MermaidParseError`.
      - **Anthropic 200 error envelope**: response with
        `body.type === 'error'` and `body.error.message = 'rate
        limited'` → throws `ProviderError('error', 'rate limited')`;
        no retry attempted.
      - **Anthropic truncation**: `stop_reason: 'max_tokens'` →
        throws `TruncationError` carrying a user-facing message;
        no retry attempted.
      - **OpenAI length truncation**: `finish_reason: 'length'` →
        throws `TruncationError`; no retry.
      - **OpenAI content filter**: `finish_reason: 'content_filter'`
        → throws `ProviderError('content_filter', …)`; no retry.
      - **HTTP error**: 401/429/500 with `error.message` body is
        wrapped in a `ProviderError` carrying status + message; no
        retry.
- A8. **URL fetch route** — `app/api/fetch-url/route.test.ts`:
      - **HTML happy path**: 200 `text/html` with
        `<script>alert(1)</script><title>X</title><p>Hello</p>`
        → returns `{title: 'X', text: 'Hello'}`. Script content
        stripped.
      - **XHTML**: 200 `application/xhtml+xml` runs the same
        HTML stripper → `<title>` extracted, scripts dropped.
      - **Plain text**: 200 `text/plain` body `Hello\nworld`
        → returns `{title: '', text: 'Hello\nworld'}` (no HTML
        stripping).
      - **Markdown**: 200 `text/markdown` body `# H\n\nbody`
        → returns `{title: '', text: '# H\n\nbody'}`.
      - **JSON**: 200 `application/json` body `{"a":1}` → returns
        `{title: '', text: '{\n  "a": 1\n}'}` (pretty-printed).
      - **Unsupported content-type**: 200
        `application/octet-stream` → 415 response
        `{error: /^unsupported content-type:/}`.
      - **50k truncation**: 200 `text/html` body > 50k chars →
        text ends with `…[truncated]`.
      - **Non-2xx upstream**: → 502 with
        `{error: 'upstream:<code>'}`.
      - **Invalid URL**: → 400 with `{error: 'invalid url'}`.
      - **Upstream timeout (>10s)**: → 504.
- A9. **PDF text extraction** — `lib/refs/pdf.test.ts` parses
      `tests/fixtures/sample.pdf` (committed) and asserts the extracted
      text contains the literal marker `THOUSAND_WORDS_FIXTURE_MARKER`.
- A10. **End-to-end happy path** (vitest + jsdom; AI fetch mocked;
      draw.io iframe stubbed via a fake postMessage harness):
      1. User enters prompt + one paste reference.
      2. Mock AI returns a flowchart fenced block.
      3. App emits a `load` postMessage to the stub iframe; assert
         the body has `action: 'load'` and `xml` starts with `<mxfile`
         and contains a `<mxGraphModel>` child.
      4. Test injects a synthetic `save` event with edited XML
         containing an extra node.
      5. Test clicks "Download Mermaid"; assert the produced text
         contains the extra node label.
- A11. **localStorage persistence** — `lib/store.test.ts`:
      - Round-trip current: `saveCurrent(x)` then `loadCurrent()`
        returns `deepEqual(x)`.
      - Round-trip config: `saveConfig(c)` then `loadConfig()`
        returns `deepEqual(c)`.
      - Debounce: 5 rapid `saveCurrent` calls within 350ms produce
        exactly 1 write (asserted via a spy on
        `localStorage.setItem`).
      - Schema mismatch (current): pre-seeding `tw:current` with
        `__v: 99`, `loadCurrent()` returns `null` and `console.warn`
        was called with a message matching `/tw:migration/`.
      - Schema mismatch (config): pre-seeding `tw:config` with
        `__v: 99`, `loadConfig()` returns `null` and the same
        warning shape is logged.
      - Reload-after-upgrade rule: pre-seeding `tw:current` with
        `diagramType: 'mindmap'` and `drawioXml: null` and
        `mermaid: 'mindmap\\nroot\\n  A\\n  B'`, with the mindmap
        converter registered, `loadCurrent()` returns the same
        state but the next render step calls `mermaidToDrawio`
        before iframe mount (assertion: a spy on
        `mermaidToDrawio` is invoked exactly once).
- A12. **Editor routing (chart-like, unknown, graph-like)** —
      `components/Router.test.tsx` and `components/CodeFallback.test.tsx`:
      - **Code-editor path**: when `diagramType` is each of `pie`,
        `sankey-beta`, `gantt`, `xychart-beta`, `quadrantChart`,
        `journey`, `timeline`, `radar`, `packet-beta`,
        `requirementDiagram`, `kanban`, OR the unknown token
        `flubdiagram`: rendered DOM does NOT contain an
        `iframe[src*="embed.diagrams.net"]` and DOES contain
        `textarea[data-testid="mermaid-code"]` plus
        `[data-testid="mermaid-preview"]`.
      - **Canvas path (implemented converter)**: when
        `diagramType` is `flowchart` AND the converter is
        registered as implemented, rendered DOM DOES contain
        `iframe[src*="embed.diagrams.net"]` and does NOT contain
        `textarea[data-testid="mermaid-code"]`.
      - **Pending-converter fallback**: when `diagramType` is
        graph-like (e.g. `gitGraph`) but
        `isConverterImplemented('gitGraph') === false` (simulated
        via the registry under test), rendered DOM falls through
        to the code-editor path (same assertions as the
        chart-like row).
- A13. **Filename behavior** — `components/Filename.test.tsx`:
      - Default value matches the regex `^tw-\d{8}-\d{4}$`
        constructed from local time. Assertion stubs `Date.now()`
        and the local-time getter to a fixed instant and verifies
        the expected literal.
      - User input is sanitized by **stripping** (not replacing)
        any character outside `[A-Za-z0-9._-]` and stripping
        leading/trailing whitespace. Assertions: typing
        `bad/name!` produces `badname`; typing `a.b-c_1` produces
        `a.b-c_1`; typing `   /// ` (sanitized result empty)
        restores the `tw-YYYYMMDD-HHmm` default.
      - Persisted to `tw:current.filename` after 350ms debounce.
- A14. **Converter registry** — `lib/converters/registry.test.ts`:
      - `isConverterImplemented('flowchart')` returns true when
        flowchart converter is registered and false otherwise.
      - The set `DEFAULT_REGISTRY.implemented` exactly equals the
        union of `SUPPORTED_TYPES` exported from every subfolder
        of `lib/converters/` excluding the registry module itself
        and `canonical.ts`. The directory walk is implemented in
        the test (or a small `lib/converters/discover.ts` helper)
        and is data-driven so that a per-type Phase only needs to
        add its folder + a `SUPPORTED_TYPES` export to participate
        in the assertion.
- A15. **CSP headers** — `app/api/__csp/csp.test.ts` (or an
      equivalent integration test using `next` test utilities):
      - Production build emits `Content-Security-Policy` header
        on the root document containing the literal substrings
        `script-src 'self'`, `worker-src 'self' blob:`,
        `frame-src https://embed.diagrams.net`, and
        `connect-src 'self' https://api.anthropic.com
        https://api.openai.com`.
- A16. **Routing function** — `lib/router.test.ts`:
      - `chooseEditor('flowchart', {implemented:
        new Set(['flowchart'])})` returns `'canvas'`.
      - `chooseEditor('mindmap', {implemented:
        new Set(['flowchart'])})` returns `'code'` (graph-like
        but no converter yet).
      - `chooseEditor('pie', {...})` returns `'code'`.
      - `chooseEditor('flubdiagram', {...})` returns `'code'`
        (unknown).

## 8. Risks and Rollback

| ID | Risk | Likelihood | Impact | Mitigation | Rollback |
|---|---|---|---|---|---|
| R1 | `embed.diagrams.net` unavailable or protocol change | Low | Critical | 10s init-timeout banner + automatic switch to code-editor mode (this fallback IS in scope, see D9 / K2 timeout) | Code-editor mode covers everything end-to-end at reduced UX |
| R2 | AI emits a graph-like type for which our converter is incomplete | Medium | Medium | A5/A6 fixture coverage; on converter exception the UI surfaces R4 fallback (notes panel + code editor) | User can hand-edit the Mermaid text |
| R3 | API key in localStorage is XSS-exfiltratable | Low | High | No rich-text inputs; no `dangerouslySetInnerHTML`; no third-party scripts; CSP per D16 in full (the `connect-src` directive is the load-bearing piece — it restricts where data can be POSTed to, foreclosing the exfil channel even on injection). The draw.io iframe runs in its own browsing context — a compromise there could exfiltrate `postMessage` payloads (R12) but cannot read host `localStorage` | User rotates the key; future migration to a passphrase-encrypted store is a separate design |
| R4 | A real-world Mermaid input fails the M→D converter | Medium | Medium | Try/catch around converter call; on failure surface "Converter couldn't handle this diagram — switching to code editor" with the notes array and the raw Mermaid pre-filled in the code editor | User edits in code |
| R5 | D→M converter loses constructs (style, custom shapes) silently | Medium | Low | D14 notes panel surfaces every dropped construct from D7; user sees what was lost | SVG export preserves the lossless artifact |
| R6 | Provider response surrounds mermaid block with prose | Medium | Low | K7 retry (budget = 1); fall through to raw-response UI if retry fails | User manually fixes the prompt or copies the response |
| R7 | PDF without text layer returns empty extraction | Medium | Low | Empty-result detection → user-facing "no extractable text" message; user pastes content | n/a — manual fallback |
| R8 | Build out of 10 graph-like converters drifts in scope / timeline | High | High | User-ratified scope (2026-05-12) with explicit multi-week timeline disclosure. Implementation doc phases converters per-type starting with flowchart; each Phase ships only its own type's A5/A6 subset green, and types whose converter is not yet shipped fall through to code-editor mode automatically (K3 unknown-type rule). v1 is "all 10 types complete"; any individual Phase release is usable. | Each Phase is independently revertable via `git revert`; partial-v1 release with code-editor fallback for the missing types is always available |
| R9 | Persistence write storm under fast typing | Low | Low | 350ms debounce per K6; A11 asserts the debounce | n/a |
| R10 | Beta Mermaid grammars (`block-beta`, `architecture-beta`, plus chart-like beta types) drift on `mermaid` package upgrade | Medium | Medium (one or more converter / preview test suites break) | `mermaid` package pinned to `~11.4.0` in §5; minor-version upgrade requires re-running A5/A6 and a re-review of K3a per-type mapping | Pin downgrade in `package.json`; new design doc to absorb the upgrade |
| R11 | AI response truncation produces unparseable Mermaid | Medium | Low | K7a detects `stop_reason`/`finish_reason` and surfaces a user error instead of attempting to render; no retry | User shortens prompt |
| R12 | `embed.diagrams.net` iframe compromise leaks `postMessage` payloads (diagram XML + Mermaid text) | Very Low | Medium (no API keys leaked; localStorage is isolated by origin) | Trust assumption documented under R1+R3; iframe origin allowlist limited to exactly `EMBED_URL` | Self-host the iframe in a future design |

### Rollback for the whole feature

Greenfield. "Rollback" means reverting to an empty repo. Each Phase in
the implementation doc must be independently revertable via `git revert`
and must leave the prior Phases' acceptance commands green.

## Glossary

- **Graph-like Mermaid type**: a Mermaid diagram type whose primitives
  are nodes and edges (or close analogues — actors and messages,
  classes and relations, states and transitions, entities and
  relations). The bright-line test is **Table T1, not the glossary
  definition**: T1 is the authoritative routing table. The
  glossary is descriptive shorthand. For `requirementDiagram`
  specifically, the type has node-edge primitives but no draw.io
  shape stencil whose preservation would survive round-trip, so it
  is routed to the code-editor path by design.
- **Chart-like Mermaid type**: a Mermaid diagram type that Table T1
  routes to the code-editor path. Descriptively, these are types
  whose primitives are axes, slices, percentages, time scales, or
  have no preserving draw.io shape representation.
- **Diagram type**: the Mermaid identifier on the first non-empty line
  of the code block (`flowchart`, `sequenceDiagram`, etc.).
- **`<mxfile>` XML**: the outer wrapper draw.io emits on `save`. Contains
  one or more `<diagram>` elements, each of which contains a single
  `<mxGraphModel>` payload (sometimes base64 + deflate encoded).
- **`<mxGraphModel>` XML**: the inner payload describing cells. The
  converters operate primarily on this layer; the wrapper is added
  before sending to the iframe.
- **Reference (Ref)**: any context attached to a generation prompt; one
  of file/paste/URL, normalized to extracted text.
- **Conversion notes**: the `notes: string[]` returned by every
  converter, describing unsupported constructs or fallbacks applied.
  Surfaced in D14 panel.
