# Implementation: thousand-words

Slug: `thousand-words`
Status: draft (round 3)
Owner: caohaotiantian@gmail.com
Created: 2026-05-12
Updated: 2026-05-12 (round 3 — addresses L2-r2 severe items;
design D17 extended with `getConverter` in `ConverterRegistry` and
A14 reframed around `SUPPORTED_TYPES` exports)
Tracks: `docs/design/thousand-words.md` (round 5 pass + r2/r3 patches)

## 1. Task Index — pointers to design

All pointers reference `docs/design/thousand-words.md` ("design").

| Design ref | What it covers | Implemented by Phase |
|---|---|---|
| D1, design §2 | Next.js 15 + TS skeleton | Phase 1 |
| D16, design §2 / R3 | CSP headers | Phase 1 |
| D3, D10, design §K6 | Provider config + persistence | Phase 2 |
| D4, design §K4 / §K7 / §K7a | AI client (Anthropic + OpenAI) | Phase 3 |
| D2 (PDF + paste), design §K5a | PDF parsing + paste/upload refs | Phase 4 |
| D2 (URL), D11, design §K5b | URL fetch route | Phase 4 |
| D9, D17, design §K3 routing | Code-editor fallback, registry, router | Phase 5 |
| D6, design §K2 | draw.io iframe + postMessage | Phase 6 |
| D5/D7 flowchart, design §K3a flowchart row | Flowchart converters | Phase 7 |
| D8, D14, K8, A13 | Export + filename + notes panel | Phase 8 |
| A10 | End-to-end happy path test | Phase 9 |
| D5/D7 sequenceDiagram, design §K3a sequence row | Sequence converters | Phase 10 |
| D5/D7 classDiagram | Class converters | Phase 11 |
| D5/D7 stateDiagram-v2 (+v1 alias) | State converters | Phase 12 |
| D5/D7 erDiagram | ER converters | Phase 13 |
| D5/D7 C4 (5 variants) | C4 converters | Phase 14 |
| D5/D7 mindmap | Mindmap converter | Phase 15 |
| D5/D7 gitGraph | gitGraph converter | Phase 16 |
| D5/D7 block-beta | block-beta converter | Phase 17 |
| D5/D7 architecture-beta + D15 | architecture-beta converter + icon set | Phase 18 |
| Final | E2E review + closeout | F |

Each Phase's "Acceptance command" rows below resolve `<TEST-CMD>` to
`npm test -- --run` per CLAUDE.md _common-commands_.

## 2. Engineering Constraints Index

- Project-level norms: `CLAUDE.md` _engineering-norms_ role.
- Four-corner subagent template + commit conventions:
  `~/.claude/skills/three-loop-workflow/references/loop-3-development.md`.
- Commit prefix for within-round fixes: `fix(phaseN-roundR): <keyword>`
  (SKILL.md "Commit conventions" section).
- TypeScript strict mode. No `any` outside vendor `.d.ts` shims.
- Test file naming: co-located `*.test.ts` / `*.test.tsx`. Route tests
  at `app/api/**/route.test.ts`.
- All Phases keep `<TEST-CMD>` green; later Phases must not regress
  earlier Phases' tests.
- **Repo-wide closing acceptance**: every Phase ends with the
  four-command block

  ```
  npm run lint
  npm run typecheck
  npm test -- --run
  npm run build
  ```

  all exiting 0. Per-Phase task-list acceptance commands above are
  in addition to (not in place of) this closing block. This makes
  design A1-A4 mechanically enforced at every Phase boundary.

## 2a. Pinned regression invariants

These acceptance assertions are fragile and must remain green after
every Phase that touches the relevant area:

| Invariant | Watch when changing |
|---|---|
| A11 store debounce + schema mismatch | any `lib/store.ts` edit, or any caller adding new writes |
| A7 truncation/retry paths | any `lib/ai/*` edit |
| A14 registry directory-match | any `lib/converters/` add/remove |
| A12 router branch coverage | any change to router, registry, or editor components |
| A8 fetch-route content-type branches | any `app/api/fetch-url/route.ts` edit |
| A15 CSP directives | any `next.config.ts` or `lib/csp.ts` edit |

## 3. Permitted skips

(Empty in v1. Any `.skip` OR `it.todo` added during development must
be removed before the Phase closes, OR a justification appended here.
Acceptance criterion A1 references this section.)

## 4. Data and Fixture Dependencies

- `tests/fixtures/sample.pdf` (Phase 4) — small PDF whose extracted text
  contains the literal marker `THOUSAND_WORDS_FIXTURE_MARKER`. To be
  generated in Phase 4 via `tools/make-fixture-pdf.ts` (script committed
  alongside the fixture).
- `lib/converters/<type>/__fixtures__/{m2d,d2m}/*.txt|*.xml` — per-type
  converter fixtures. Each Phase 7+ adds its own set.
- No external service credentials are required by any test.

## 5. Regression Protection

Each Phase declares a "Regression set" of prior Phases' test files that
**must continue to pass** (`npm test -- --run --reporter=verbose` shows
them green). Any Phase that breaks a Regression set test is
auto-rejected at the review step.

## 6. Phase Breakdown

### Phase 1 — Project skeleton + tooling + CSP

**Entry condition**: greenfield repo with `CLAUDE.md` and
`docs/design/thousand-words.md` present. `docs/implementation/`
populated with this file.

**Design references**: design §1, §2 D1, §K1, §3 (non-goals), §5
(dependencies), R3, D16.

**Task list (TDD-ordered)**:

1. **T1.1 (test)**: `app/page.test.tsx` — invariant: "the page mounts
   without throwing and exposes the `data-testid='app-root'` element
   on the rendered DOM. Render must not log any React warnings to
   `console.error`." Assertions: `screen.getByTestId('app-root')`
   resolves; `console.error` spy was called 0 times.
2. **T1.2 (test)**: `lib/csp.test.ts` — `buildCsp()` returns a single
   string whose ordered-substring search finds all five literal
   substrings from design A15:
   - `script-src 'self'`
   - `worker-src 'self' blob:`
   - `frame-src https://embed.diagrams.net`
   - `connect-src 'self'`
   - `https://api.anthropic.com https://api.openai.com`
3. **T1.3 (impl)**: scaffold Next.js 15 + TS strict + Tailwind.
   `package.json` declares `dev`, `build`, `start`, `lint`,
   `typecheck`, `test` scripts. **All runtime deps from design §5
   are pinned in this Phase** so later Phases only need `import`,
   not `npm install`:
   - `next`, `react`, `react-dom` (Next 15 + React 19)
   - `mermaid ~11.4.0`
   - `@mermaid-js/parser` (compatible with mermaid ~11.4.0; used by
     per-type converters that have a typed Langium grammar exposed
     — note: flowchart is NOT exposed by 0.3.x, so the flowchart
     converter ships a hand-rolled parser per Phase 7 round 2)
   - `pdfjs-dist ~4.0`
   - `node-html-parser ~6`
   - `tailwindcss`, `postcss`, `autoprefixer`
   Dev deps: `typescript`, `vitest`, `@vitejs/plugin-react`,
   `@testing-library/react`, `@testing-library/jest-dom`, `jsdom`,
   `eslint`, `eslint-config-next`, `prettier`,
   `@types/react`, `@types/react-dom`, `@types/node`.
4. **T1.4 (impl)**: `app/page.tsx` minimal
   `<main data-testid='app-root'>` skeleton. `app/layout.tsx`.
5. **T1.5 (impl)**: `lib/csp.ts` exporting `buildCsp(): string`
   producing the full A15-compliant string. Configure
   `next.config.ts` `async headers()` to emit
   `Content-Security-Policy: <buildCsp()>` on `source: '/(.*)'`.
6. **T1.6 (impl)**: `vitest.config.ts` — `environment: 'jsdom'`,
   `globals: true`, path aliases mirroring `tsconfig.json` paths.
   `deps: { inline: [/mermaid/] }` (mermaid is ESM-only and needs
   inlining under vitest).
7. **T1.7 (impl)**: ESLint with `eslint-config-next` + Prettier
   plugin. `.prettierrc.json` pins: `printWidth: 100`,
   `tabWidth: 2`, `singleQuote: true`, `semi: true`,
   `trailingComma: 'all'`, `arrowParens: 'always'`.

**Acceptance commands** (all must exit 0):

```
npm install
npm run lint
npm run typecheck
npm test -- --run
npm run build
```

**Regression set**: none (first Phase).

**Exit condition**: all five commands above pass. The dev server
(`npm run dev`) starts and serves the skeleton at
`http://localhost:3000` with the four CSP directives set on the
root document.

---

### Phase 2 — localStorage store + provider config UI

**Entry condition**: Phase 1 closed.

**Design references**: D3, D10, design §K6.

**Task list (TDD-ordered)**:

1. **T2.1 (test)**: `lib/store.test.ts` covers the four A11 cases —
   round-trip current, round-trip config, 350ms debounce (5 calls
   → 1 write), schema mismatch (current + config).
   Acceptance command: `npm test -- --run lib/store.test.ts`.
2. **T2.2 (impl)**: `lib/store.ts` exports `saveCurrent`,
   `loadCurrent`, `saveConfig`, `loadConfig` with `__v: 1` schema
   and the debounced write helper. Schema mismatch returns
   `null` and logs `console.warn('tw:migration: incompatible
   schema v=…')`.
3. **T2.3 (test)**: `components/ProviderConfig.test.tsx` —
   invariant: "the submit handler persists the *exact* values the
   user entered, in the same shape `saveConfig` expects". Renders
   the four form fields; `userEvent.type` fills each with a distinct
   value (e.g. `provider: 'anthropic'`, `baseUrl:
   'https://example.test/v1'`, `apiKey: 'sk-abc'`,
   `model: 'claude-test'`); submit; asserts `saveConfig` spy was
   called exactly once with
   `{__v: 1, provider: 'anthropic', baseUrl: 'https://example.test/v1',
   apiKey: 'sk-abc', model: 'claude-test'}`.
   Acceptance command:
   `npm test -- --run components/ProviderConfig.test.tsx`.
4. **T2.4 (impl)**: `components/ProviderConfig.tsx`:
   - `provider` field: `<select>` with options `anthropic`,
     `openai`; default option `anthropic` when
     `loadConfig()` returns `null`.
   - `baseUrl`, `apiKey`, `model` fields: `<input type='text'>`
     (apiKey may use `type='password'` for UX). Defaults: empty
     strings.
   - Submit button labeled `Save`. On submit, calls `saveConfig`
     with `{__v: 1, provider, baseUrl, apiKey, model}`.
   - On mount, prefill from `loadConfig()` when non-null.
5. **T2.5 (impl)**: wire the dialog into `app/page.tsx`. Auto-open
   when `loadConfig()` returns null.

**Acceptance commands**:

```
npm test -- --run lib/store.test.ts
npm test -- --run components/ProviderConfig.test.tsx
npm test -- --run
npm run typecheck
```

**Regression set**: `app/page.test.tsx`, `lib/csp.test.ts`.

**Exit condition**: A11 (current+config round-trip, debounce,
schema mismatch) and the ProviderConfig test pass. The app
auto-opens the config dialog on first visit and persists the
config across reloads.

---

### Phase 3 — AI client (Anthropic + OpenAI)

**Entry condition**: Phase 2 closed.

**Design references**: D4, design §K4, §K7, §K7a, §5
(`AI_MAX_TOKENS`).

**Task list (TDD-ordered)**:

1. **T3.1 (test)**: `lib/ai/constants.test.ts` asserts
   `AI_MAX_TOKENS === 8192`.
   Acceptance command: `npm test -- --run lib/ai/constants.test.ts`.
2. **T3.2 (test)**: `lib/ai/parse.test.ts` — invariant: "the parser
   extracts exactly the *first* fenced ```` ```mermaid ```` block
   from arbitrary surrounding prose; derives `type` from the
   block's first non-empty line; strips fence delimiters from
   returned `mermaid`." Fixtures:
   - Bare block: `'```mermaid\nflowchart TD\nA-->B\n```'` →
     `{mermaid: 'flowchart TD\nA-->B', type: 'flowchart'}`.
   - Prose prefix: `'Here is the diagram:\n\n```mermaid\nsequenceDiagram\nA->>B: x\n```\n\nLet me know if…'`
     → `{mermaid: 'sequenceDiagram\nA->>B: x', type: 'sequenceDiagram'}`.
   - Multiple blocks: returns the *first*; second block ignored.
   - Block with blank lines before type: leading blank lines skipped,
     type taken from first non-empty line.
   - No fenced block: returns `null`.
   - Fence but wrong language (`'```js\n…\n```'`): returns `null`.
3. **T3.3 (impl)**: `lib/ai/constants.ts`, `lib/ai/parse.ts`,
   plus the `MermaidParseError`, `TruncationError`,
   `ProviderError` classes in `lib/ai/errors.ts`.
4. **T3.4 (test)**: `lib/ai/anthropic.test.ts` covers all six
   A7 Anthropic rows — happy, retry, 200-error envelope,
   truncation, HTTP error, retry-with-prior-assistant-turn.
   Acceptance command: `npm test -- --run lib/ai/anthropic.test.ts`.
5. **T3.5 (impl)**: `lib/ai/anthropic.ts` exporting
   `callAnthropic(config, prompt): Promise<{mermaid, type}>`.
6. **T3.6 (test)**: `lib/ai/openai.test.ts` covers all OpenAI
   A7 rows — happy, retry, length truncation, content_filter,
   HTTP error.
   Acceptance command: `npm test -- --run lib/ai/openai.test.ts`.
7. **T3.7 (impl)**: `lib/ai/openai.ts` exporting
   `callOpenAI(config, prompt): Promise<{mermaid, type}>`.
8. **T3.8 (impl)**: `lib/ai/client.ts` dispatch switch on
   `config.provider`.

**Acceptance commands**:

```
npm test -- --run lib/ai/
npm test -- --run
npm run typecheck
```

**Regression set**: all Phase 1-2 tests.

**Exit condition**: A7 (all eight assertion rows) passes.

---

### Phase 4 — Reference inputs (paste + upload + URL fetch)

**Entry condition**: Phase 3 closed.

**Design references**: D2, D11, design §K5a, §K5b.

**Task list (TDD-ordered)**:

1. **T4.1 (test)**: `lib/refs/pdf.test.ts` parses
   `tests/fixtures/sample.pdf` and asserts the extracted text
   contains the literal marker `THOUSAND_WORDS_FIXTURE_MARKER`
   (design A9). The test is *written* first per TDD; it will
   not *pass* until T4.2 commits the fixture and T4.3 ships
   `lib/refs/pdf.ts`.
2. **T4.2 (impl)**: `tools/make-fixture-pdf.ts` (one-shot
   script) generating `tests/fixtures/sample.pdf` with the
   marker text. Commit both the script and the generated PDF.
3. **T4.3 (impl)**: `lib/refs/pdf.ts` lazily importing
   `pdfjs-dist`, configuring the worker URL to a same-origin
   asset (`public/pdf-worker/pdf.worker.min.mjs` — committed
   from the package).
4. **T4.4 (test)**: `app/api/fetch-url/route.test.ts` covers
   all ten A8 branches (HTML, XHTML, plain, markdown, JSON, 415,
   50k truncation, non-2xx, invalid URL, timeout).
5. **T4.5 (impl)**: `app/api/fetch-url/route.ts` implementing the
   K5b dispatch with `node-html-parser`. Use `AbortController`
   for the 10s timeout.
6. **T4.6 (test)**: `components/RefInput.test.tsx` — invariant: "the
   panel produces a `Ref[]` whose shape and content match design
   K6's schema for each input variety." Renders textarea (paste),
   `<input type='file' multiple accept='.pdf,.md,.txt'>`, URL list
   textarea (one URL per line); on submit:
   - Paste textarea with `"hello world"` produces
     `{kind: 'paste', name: 'paste-1', text: 'hello world'}`.
   - Uploaded `.md` file `notes.md` with body `'# Title'` produces
     `{kind: 'file', name: 'notes.md', text: '# Title'}`.
   - Uploaded `.pdf` invokes `lib/refs/pdf.extract` (spy) and uses
     its return value.
   - URL line `https://example.com/foo` invokes
     `fetch('/api/fetch-url', …)` (spy) and produces
     `{kind: 'url', name: 'https://example.com/foo', text: <body>}`
     (per design K5b "Ref.name stores the original URL string").
   - The callback is invoked exactly once with the full `Ref[]`
     in input-order.
7. **T4.7 (impl)**: `components/RefInput.tsx`.

**Acceptance commands**:

```
npm test -- --run lib/refs/pdf.test.ts
npm test -- --run app/api/fetch-url/route.test.ts
npm test -- --run components/RefInput.test.tsx
npm test -- --run
npm run typecheck
```

**Regression set**: all Phase 1-3 tests.

**Exit condition**: A8 and A9 pass; RefInput component renders and
emits `Ref[]` to its parent.

---

### Phase 5 — Converter registry + router + chart-like fallback

**Entry condition**: Phase 4 closed.

**Design references**: D9, D17, design §K3, §K3a (chart-like rows).

**Task list (TDD-ordered)**:

1. **T5.1 (test)**: `lib/converters/registry.test.ts` covers A14:
   `isConverterImplemented` returns true for registered types;
   the implemented set matches directory contents under
   `lib/converters/`.
2. **T5.2 (impl)**: `lib/converters/registry.ts` with
   `DiagramType`, `ConverterRegistry`, `isConverterImplemented`,
   `getConverter`, and `DEFAULT_REGISTRY` (initially empty since
   no per-type converter has shipped yet — Phase 7+ adds them).
3. **T5.3 (test)**: `lib/router.test.ts` covers A16: four
   `chooseEditor` cases.
4. **T5.4 (impl)**: `lib/router.ts` exporting
   `chooseEditor(type, registry)`.
5. **T5.5 (test)**: `components/CodeFallback.test.tsx` covers A12
   chart-like / unknown / pending-converter rows.
6. **T5.6 (impl)**: `components/CodeFallback.tsx` with a
   `<textarea>` + a live `mermaid` SVG preview. Use `mermaid`
   npm package with `mermaid.initialize({startOnLoad: false})`
   and explicit render on debounce.
7. **T5.7 (test)**: `components/Router.test.tsx` covers A12
   canvas-path row. Construct a fixture
   `ConverterRegistry = { implemented: new Set(['flowchart']),
   getConverter: (_type) => STUB_CONVERTER }` where
   `STUB_CONVERTER = { mermaidToDrawio: () => ({xml:
   '<mxfile><diagram><mxGraphModel/></diagram></mxfile>', notes:
   []}), drawioToMermaid: () => ({text: '', notes: []}) }`. Pass
   the fixture registry to Router via its **`registry` prop** (the
   prop is defined in T5.8). The Router test does NOT mutate
   `DEFAULT_REGISTRY`. Assertion: with `diagramType='flowchart'`
   and the fixture registry, the rendered DOM contains an
   `iframe[src*="embed.diagrams.net"]` (placeholder iframe shell
   from T5.8, not the full Phase-6 DrawioFrame).
8. **T5.8 (impl)**: `components/Router.tsx` exposes a
   `registry: ConverterRegistry` prop (defaults to
   `DEFAULT_REGISTRY`). When `chooseEditor(diagramType,
   registry) === 'canvas'`, the Router calls
   `registry.getConverter(diagramType).mermaidToDrawio(mermaid)`
   to obtain XML, then renders a placeholder
   `<iframe data-testid='drawio-frame'
   src='https://embed.diagrams.net/?embed=1&proto=json'
   data-xml={xml}/>`. The real `DrawioFrame` component (Phase 6)
   will replace this shell and consume the XML via
   `postMessage`.

**Acceptance commands**:

```
npm test -- --run lib/converters/registry.test.ts
npm test -- --run lib/router.test.ts
npm test -- --run components/CodeFallback.test.tsx
npm test -- --run components/Router.test.tsx
npm test -- --run
```

**Regression set**: all Phase 1-4 tests.

**Exit condition**: A12, A14, A16 pass. Router selects between
`CodeFallback` and the placeholder iframe shell per design A12.
End-to-end integration (RefInput → AI → Router into `app/page.tsx`)
is deferred to Phase 9.

---

### Phase 6 — draw.io iframe + postMessage protocol

**Entry condition**: Phase 5 closed.

**Design references**: D6, design §K2 (table T2), R1.

**Task list (TDD-ordered)**:

1. **T6.1 (test)**: `components/DrawioFrame.test.tsx` covers:
   - On mount, renders an `<iframe>` whose `src` starts with
     `https://embed.diagrams.net/?embed=1&proto=json`.
   - On receiving an `init` postMessage from the iframe origin,
     posts back a `{action: 'load', xml: '<mxfile>…'}` message
     containing the provided XML prop.
   - On receiving `{event: 'save', xml: …}`, calls the `onSave`
     prop with the XML.
   - On 10s without `init`, calls the `onTimeout` prop.
   - Ignores messages from other origins.
2. **T6.2 (impl)**: `components/DrawioFrame.tsx` implementing
   the postMessage handshake from T2 (init → load → save /
   autosave / export). Origin check
   `=== 'https://embed.diagrams.net'`.
3. **T6.3 (test)**: `components/ExportSvg.test.tsx` asserts that
   calling the host's `exportSvg()` callback posts
   `{action: 'export', format: 'xmlsvg', xml: '<mxfile>…'}` and
   resolves with the data URL returned in the
   `{event: 'export', data: …}` reply.
4. **T6.4 (impl)**: `components/DrawioFrame.tsx` `exportSvg`
   method.

5. **T6.5 (test)**: `components/Router.integration.test.tsx`
   asserts that when Router is rendered with
   `diagramType='flowchart'` and the fixture registry, the real
   `DrawioFrame` mounts (assert by finding
   `[data-testid='drawio-frame']` AND by spying on the
   postMessage `init` listener attachment — `addEventListener`
   spy called with `'message'`).

**Acceptance commands**:

```
npm test -- --run components/DrawioFrame.test.tsx
npm test -- --run components/ExportSvg.test.tsx
npm test -- --run components/Router.integration.test.tsx
npm test -- --run
```

Plus §2 closing block.

**Regression set**: all Phase 1-5 tests. In particular
`components/Router.test.tsx` canvas-path row must continue to
pass with the real `DrawioFrame` swapped in.

**Exit condition**: T6.1-T6.5 tests pass; §2 closing block
exits 0. The `DrawioFrame` component replaces the Phase-5
placeholder iframe shell in `components/Router.tsx`.

---

### Phase 7 — Flowchart converter (Mermaid ↔ draw.io)

**Entry condition**: Phase 6 closed.

**Design references**: D5, D7, design §K3a "flowchart" row, §A5
"flowchart" row, §A6.

**Task list (TDD-ordered)**:

**Before implementation**: read design §K3a "flowchart" row for the
target draw.io shape vocabulary; design §A5 "flowchart" row for the
12-fixture coverage list; design §A6 for the canonical-form
round-trip definition.

1. **T7.1 (test)**: `lib/converters/canonical.test.ts` — one
   focused test per A6 normalization step (5 tests minimum), plus
   3 integration tests on multi-step inputs:
   - Step 1 (whitespace strip): `'  A --> B  '` canonicalizes
     identically with and without surrounding spaces.
   - Step 2 (comment+blank strip): `'%% comment\n\nA --> B'`
     canonicalizes to the same as `'A --> B'`.
   - Step 3 (id remapping by first-occurrence order):
     `'node1 --> node2'` and `'X --> Y'` produce the same canonical
     form (`'A --> B'`).
   - Step 4 (classDef sort): two inputs identical except for
     classDef order canonicalize equal.
   - Step 5 (subgraph member order): two subgraph blocks identical
     except for member order canonicalize equal.
2. **T7.2 (impl)**: `lib/converters/canonical.ts`.
3. **T7.3 (test)**: `lib/converters/flowchart/m2d.test.ts` runs
   the 12 fixtures enumerated in design A5 flowchart row. Each
   fixture asserts (per A5 (i)-(v)): well-formed XML, expected
   cell ids / vertex / edge / source / target attributes,
   expected `value` text (HTML-decoded), parent-child
   preservation for subgraphs, snapshot match on `notes[]`.
4. **T7.4 (impl)**: `lib/converters/flowchart/m2d.ts` exporting
   `mermaidToDrawio(text)`. Parsing strategy: `@mermaid-js/parser`
   0.3.x does NOT expose flowchart (only `info | packet | pie |
   architecture | gitGraph`), so the flowchart converter ships a
   hand-rolled regex parser covering the A5 construct list.
   Layout: deterministic grid layout, positions stored in
   `mxGeometry` (the `Converter.mermaidToDrawio` contract is
   synchronous; layout fidelity is not asserted by A5 or A6).
5. **T7.5 (test)**: `lib/converters/flowchart/d2m.test.ts` runs
   round-trip A6 against the same 12 fixtures, asserting
   `canonicalize(d2m(m2d(mermaid₀))) === canonicalize(mermaid₀)`.
6. **T7.6 (impl)**: `lib/converters/flowchart/d2m.ts` exporting
   `drawioToMermaid(xml, 'flowchart')`. Parsing strategy: parse
   the inner `<mxGraphModel>` (via `node-html-parser` or
   `DOMParser`), group by parent-child for subgraphs, walk
   edges by `source`/`target`.
7. **T7.7 (impl)**: create `lib/converters/flowchart/index.ts`
   exporting:
   - `SUPPORTED_TYPES: ['flowchart', 'graph'] as const` (the
     two first-line tokens this converter handles).
   - `CONVERTER: Converter` — `{mermaidToDrawio, drawioToMermaid}`.
   In `lib/converters/registry.ts`, the `DEFAULT_REGISTRY` is
   built by importing every `lib/converters/*/index.ts`,
   summing `SUPPORTED_TYPES` into `implemented`, and routing
   `getConverter` to the matching folder's `CONVERTER`. No
   test-file change is needed: A14's data-driven directory walk
   reads each folder's `SUPPORTED_TYPES` export and self-updates.

**Acceptance commands**:

```
npm test -- --run lib/converters/canonical.test.ts
npm test -- --run lib/converters/flowchart/
npm test -- --run lib/converters/registry.test.ts
npm test -- --run
```

**Regression set**: all Phase 1-6 tests; in particular Phase 5's
A12 canvas-path row should now pass against the real registry.

**Exit condition**: A5 flowchart row + A6 round-trip for all 12
flowchart fixtures pass. The end-to-end app can now generate a
flowchart, edit it in the iframe, and the registry routes
flowcharts to the canvas.

---

### Phase 8 — Export (SVG + Mermaid) + filename + notes panel

**Entry condition**: Phase 7 closed.

**Design references**: D8, D14, K8, A13, R1 fallback (D8 mermaid
render path).

**Task list (TDD-ordered)**:

1. **T8.1 (test)**: `components/Filename.test.tsx` covers all
   A13 rows (default format, sanitization strip, empty-restore).
2. **T8.2 (impl)**: `components/Filename.tsx` with the local-time
   default and the strip-sanitizer.
3. **T8.3 (test)**: `lib/svg.test.ts` covers all three D8 paths
   with strict argument-equality assertions:
   - **drawio-canvas (graph-like, iframe healthy)**: given a stub
     `DrawioFrame` whose `exportSvg()` resolves with a known
     data URL `data:image/svg+xml;base64,<KNOWN>`, the
     `downloadSvg(state)` helper with `state.editorMode === 'canvas'`
     decodes the data URL and returns exactly `atob('<KNOWN>')`
     bytes. The mermaid-render path is NOT invoked.
   - **mermaid-render (chart-like)**: given `state.editorMode ===
     'code'` and `state.diagramType === 'pie'` and a stub
     `mermaid.render` returning `{svg: '<svg id="m"/>'}`, the
     helper calls `mermaid.render(<id>, state.mermaid)` with the
     exact mermaid text and returns those bytes.
   - **mermaid-render under R1 fallback (graph-like in code
     mode)**: given `state.editorMode === 'code'` (R1 fallback
     active) and `state.diagramType === 'flowchart'`, the
     helper selects the mermaid-render path (drawio-canvas
     path NOT invoked even though the type is graph-like).
4. **T8.4 (impl)**: `lib/svg.ts` + glue in `app/page.tsx`
   wiring the two paths together.
5. **T8.5 (test)**: `components/NotesPanel.test.tsx` — invariant:
   "every note's text content appears in the rendered DOM, exactly
   once each, in the order provided." Given notes
   `['unsupported shape: hexagon', 'edge style dropped: dashed']`,
   the rendered DOM contains both literal strings (in order) within
   `<li>` elements. With `notes={[]}`, the panel root element is
   not rendered (or has `hidden=true`).
6. **T8.6 (impl)**: `components/NotesPanel.tsx`.

**Acceptance commands**:

```
npm test -- --run components/Filename.test.tsx
npm test -- --run lib/svg.test.ts
npm test -- --run components/NotesPanel.test.tsx
npm test -- --run
```

**Regression set**: all Phase 1-7 tests.

**Exit condition**: A13 passes. Download SVG + Download Mermaid
buttons work end-to-end for both flowchart (canvas) and any
chart-like type (code mode).

---

### Phase 9 — End-to-end happy-path test + page glue

**Entry condition**: Phase 8 closed.

**Design references**: A10. This Phase finally wires together
the components produced in Phases 2-8 inside `app/page.tsx`:
`ProviderConfig` (Phase 2), `RefInput` (Phase 4), AI client
(Phase 3), Router (Phase 5/6), Filename (Phase 8), NotesPanel
(Phase 8), export buttons (Phase 8).

**Task list (TDD-ordered)**:

1. **T9.1 (test)**: `app/page.e2e.test.tsx` implements the
   5-step A10 flow with the AI mocked to return a known
   flowchart fenced block and the iframe stubbed (via the same
   postMessage harness from Phase 6 tests).
2. **T9.2 (impl)**: minimum glue in `app/page.tsx` to make
   T9.1 pass. **Phase 9 adds no new exported modules under
   `components/`, `lib/`, or `app/api/`**. It is permitted to
   add page-local state (`useState`), event handlers, and a
   `Generate` button inline in `app/page.tsx`. It may also
   introduce small page-local helper functions if needed for
   clarity, but those stay inside `app/page.tsx` (no new files).

**Acceptance commands**:

```
npm test -- --run app/page.e2e.test.tsx
npm test -- --run
npm run build
```

**Regression set**: all Phase 1-8 tests.

**Exit condition**: A10 passes. The app is functionally
complete for **flowchart** + all chart-like types. The remaining
Phases (10-18) add per-type canvas support for the other
graph-like types; the app continues to function (with code-mode
fallback) for those types in the meantime.

---

### Phases 10-18 — Per-type converters (template)

Phases 10-18 follow a uniform template, parameterized by the
type. **Before starting a Phase**, the implementer must read:
- Design `§K3a` row for `<type>` — target draw.io shape vocabulary.
- Design `§A5` row for `<type>` — fixture-set coverage list.
- Design `§A6` — canonical-form round-trip definition (same as
  Phase 7).
- Design `§K3a` notes column for type-specific edge cases.

Each Phase implements:

1. **Tn.1 (test)**: `lib/converters/<type>/m2d.test.ts` runs the
   per-type fixture set. Per-fixture assertions are the same shape
   as Phase 7 T7.3: well-formed XML, expected cells, expected
   labels, parent-child preserved, `notes[]` snapshot.
2. **Tn.2 (impl)**: `lib/converters/<type>/m2d.ts`. Parser
   strategy: check whether `@mermaid-js/parser` 0.3.x exposes the
   type (current exports: `info | packet | pie | architecture |
   gitGraph`). For exposed types, import the typed parser. For
   unexposed types, ship a hand-rolled regex parser modeled after
   the flowchart pattern (Phase 7 round 2).
3. **Tn.3 (test)**: `lib/converters/<type>/d2m.test.ts` runs A6
   round-trip against the same fixtures using `canonicalize`
   from `lib/converters/canonical.ts` (Phase 7).
4. **Tn.4 (impl)**: `lib/converters/<type>/d2m.ts`.
5. **Tn.5 (impl)**: create `lib/converters/<folder>/index.ts`
   exporting `SUPPORTED_TYPES: ReadonlyArray<DiagramType>` (one or
   more first-line tokens this converter handles — typically one
   per Phase, but Phase 14's C4 folder exports all five C4
   tokens) and `CONVERTER: Converter`. A14's data-driven walk
   imports the new folder automatically; no test edit needed.

**Acceptance commands per Phase**:

```
npm test -- --run lib/converters/<type>/
npm test -- --run lib/converters/registry.test.ts
npm test -- --run
```

**Regression set per Phase**: all prior Phase tests.

**Exit condition per Phase**: A5 row + A6 row for `<type>` pass.

**Phase-by-Phase type assignment**:

| Phase | type | Notes |
|---|---|---|
| 10 | `sequenceDiagram` | uml lifeline / messages; 8 fixtures (A5 row) |
| 11 | `classDiagram` | umlClass + relations; 8 fixtures |
| 12 | `stateDiagram-v2` (+ v1 alias auto-upgraded per §K3) | umlState; 6 fixtures |
| 13 | `erDiagram` | entityRelation; 6 fixtures |
| 14 | `C4Context` + 4 variants | One folder `lib/converters/c4/` exports `SUPPORTED_TYPES: ['C4Context', 'C4Container', 'C4Component', 'C4Dynamic', 'C4Deployment']`. Internal dispatch via a `variant` parameter. mxgraph.c4.* shapes; 4 fixtures cover Person, System, Container, Component, Rel, System_Boundary across the variants |
| 15 | `mindmap` | tree of rounded rectangles; 4 fixtures |
| 16 | `gitGraph` | branches as swimlanes, commits as cells; 4 fixtures; advanced constructs (cherry-pick/checkout/orientation) recorded in notes per §3 |
| 17 | `block-beta` | grid layout; 4 fixtures; beta grammar pinned to Mermaid `~11.4.0` |
| 18 | `architecture-beta` + D15 icons | Task order is icon-set-first: (a) enumerate icons in `lib/converters/architecture-beta/icons.ts` (≤30 names), (b) commit SVG assets under `public/icons/`, (c) write fixtures referencing those icons, (d) m2d/d2m converters. The icon enumeration must cover every icon used in the fixtures. Unknown icon names fall back to a generic rectangle and emit a `notes[]` entry |

---

### Phase F — End-to-end review and closeout

**Entry condition**: Phase 18 closed; v1 release-ready.

**Design references**: SKILL.md F section,
`~/.claude/skills/three-loop-workflow/references/end-to-end-review.md`.

**Task list**:

1. Fresh subagent runs the end-to-end review per the F template.
2. Document consolidation: prune ephemera from `docs/design/`
   and `docs/implementation/`, add closure block, link
   supersedes / superseded-by if any.

**Acceptance commands**:

```
npm run lint
npm run typecheck
npm test -- --run
npm run build
```

All exit 0. Plus: F-review verdict pass; documents closed.

## 7. Open items reserved for L3 design conversations

These are intentionally deferred to L3 because they are
implementation details that don't change the design:

- The exact mapping of Mermaid's `linkStyle` / `style` directives
  to draw.io edge styles for the flowchart converter — choose
  during Phase 7 dev.
- The grid-layout spacing used by `m2d.ts` — tuned per type
  starting at Phase 7. (elkjs was dropped at Phase 7 round 2
  because its async API does not fit the synchronous `Converter`
  contract; if a Phase needs proper Sugiyama layout it should
  pre-compute and cache positions or escalate the contract to
  async via a new design round.)
- The exact CSS / Tailwind theme for the UI — tuned during the
  component Phases.
