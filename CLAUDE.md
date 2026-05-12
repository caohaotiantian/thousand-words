# thousand-words

A web app that turns a natural-language prompt plus reference documents into an
editable architecture diagram, with Mermaid + SVG export.

## Role anchor map (three-loop-workflow)

| Role | Heading below |
|---|---|
| _repo-workflow_ | "## Repo workflow" |
| _load-bearing-docs_ | "## Load-bearing documents" |
| _language-policy_ | "## Language policy" |
| _common-commands_ | "## Common commands" |
| _engineering-norms_ | "## Engineering norms" |

## Repo workflow

- Entry point for any non-trivial change: the three-loop-workflow skill at
  `~/.claude/skills/three-loop-workflow/`. Author L1 design under
  `docs/design/<task-slug>.md`, L2 implementation under
  `docs/implementation/<task-slug>.md`, then L3 development.
- Single maintainer at present. The user (`caohaotiantian@gmail.com`) makes all
  escalation decisions.
- Branching: trunk is `master`. Phase work commits directly to trunk in this
  project (small team, no PR review gate).

## Load-bearing documents

These files are protected by the full L1/L2/L3 cycle. Modifying them requires a
new design document:

- `CLAUDE.md` (this file)
- `docs/design/*.md`
- `docs/implementation/*.md`
- `package.json` `name`, `scripts`, and `dependencies` keys (the public
  contract of how the app is built and run)
- `next.config.*` if/when created
- Any `app/api/**/route.ts` file (server-side HTTP contract)

Source files under `app/`, `components/`, `lib/`, and tests are **not**
load-bearing on their own — internal refactors there follow normal Surgical
Changes discipline without a new design doc.

## Language policy

- All process docs (`docs/design/`, `docs/implementation/`, `CLAUDE.md`) are
  written in English.
- Source code comments, identifiers, commit messages, and PR descriptions are
  English.
- User-facing UI strings are English for v1; i18n is out of scope.
- Terminology consistency: a term defined in a design doc must be used
  identically across implementation doc, code identifiers, and UI copy. Drift
  is a severe issue at review.

## Common commands

Resolve `<TEST-CMD>` and `<ACCEPT-CMD>` references from this table.

| Symbol | Concrete command |
|---|---|
| `<TEST-CMD>` | `npm test -- --run` (vitest in run-once mode) |
| `<TYPECHECK-CMD>` | `npm run typecheck` |
| `<LINT-CMD>` | `npm run lint` |
| `<BUILD-CMD>` | `npm run build` |
| `<DEV-CMD>` | `npm run dev` |

Per-Phase `<ACCEPT-CMD>` values are declared in the implementation document
and must be runnable from the repo root.

## Engineering norms

- **Stack**: Next.js 15 (App Router) + TypeScript strict mode + React 19 +
  Tailwind CSS for styling.
- **Testing**: vitest for unit/component tests; co-located `*.test.ts` and
  `*.test.tsx` next to the module they cover. Server route tests live under
  `app/api/**/route.test.ts`.
- **No defensive code at trusted boundaries.** Validate at HTTP request entry
  (Zod) and at the AI response boundary. Trust internal modules.
- **No premature abstractions.** Three similar lines is better than a wrong
  generic helper.
- **No silent fallbacks for misconfiguration.** If the AI provider config is
  missing, the UI shows an actionable error — it does not pretend to work.
- **Surgical Changes**: every commit's diff traces to a Deliverable in the
  design doc or an explicit user decision recorded in the design doc.

## Repo orientation

```
thousand-words/
├── CLAUDE.md                       # this file
├── docs/
│   ├── design/                     # L1 design documents
│   └── implementation/             # L2 implementation documents
├── app/                            # Next.js App Router (created by Phase 1)
│   ├── page.tsx                    # main UI
│   ├── layout.tsx
│   └── api/                        # server-side routes
├── components/                     # React components
├── lib/                            # shared utilities (AI client, converters)
└── public/                         # static assets
```
