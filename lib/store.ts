/**
 * localStorage persistence for thousand-words.
 *
 * Anchors:
 *  - Design D3/D10/§K6 (persistence schema + write cadence).
 *  - Acceptance A11 (round-trip, debounce, schema mismatch).
 *
 * Two keys, both JSON-encoded with `__v: 1`:
 *  - `tw:current` — in-flight diagram state (prompt, refs, mermaid, xml, ...).
 *    Writes via `saveCurrent` are debounced 350ms (design K6: prompt /
 *    paste / URL list / filename inputs are debounced).
 *  - `tw:config` — provider config. Writes via `saveConfig` are immediate
 *    (design K6: "Provider config change ... write immediately").
 *
 * Schema mismatch policy: `loadCurrent` / `loadConfig` return `null` and
 * emit `console.warn('tw:migration: incompatible schema v=<n> (expected 1)')`.
 */

export type RefKind = 'file' | 'paste' | 'url';

export interface Ref {
  kind: RefKind;
  name: string;
  text: string;
}

export interface CurrentState {
  __v: 1;
  prompt: string;
  refs: Ref[];
  mermaid: string;
  drawioXml: string;
  /**
   * Mermaid first-line token (e.g. 'flowchart', 'pie'). Empty string when no
   * diagram has been generated yet. The full DiagramType union lives in the
   * Phase-5 converter registry; Phase 2 only needs the field to exist.
   */
  diagramType: string;
  filename: string;
  updatedAt: number;
}

export interface ProviderConfigState {
  __v: 1;
  provider: 'anthropic' | 'openai';
  baseUrl: string;
  apiKey: string;
  model: string;
}

const STORAGE_KEY_CURRENT = 'tw:current';
const STORAGE_KEY_CONFIG = 'tw:config';
const CURRENT_DEBOUNCE_MS = 350;

const isBrowser = (): boolean =>
  typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';

function warnMigration(version: unknown): void {
  console.warn(
    `tw:migration: incompatible schema v=${String(version)} (expected 1)`,
  );
}

/**
 * Module-scoped debounce slot for `saveCurrent`. Each call clears the prior
 * timer and reschedules. The most-recent payload wins.
 */
let currentTimer: ReturnType<typeof setTimeout> | null = null;
let pendingCurrent: CurrentState | null = null;

function flushCurrent(): void {
  if (pendingCurrent === null) return;
  if (!isBrowser()) {
    pendingCurrent = null;
    return;
  }
  try {
    localStorage.setItem(STORAGE_KEY_CURRENT, JSON.stringify(pendingCurrent));
  } finally {
    pendingCurrent = null;
  }
}

export function saveCurrent(state: CurrentState): void {
  pendingCurrent = state;
  if (currentTimer !== null) {
    clearTimeout(currentTimer);
  }
  currentTimer = setTimeout(() => {
    currentTimer = null;
    flushCurrent();
  }, CURRENT_DEBOUNCE_MS);
}

export function loadCurrent(): CurrentState | null {
  if (!isBrowser()) return null;
  const raw = localStorage.getItem(STORAGE_KEY_CURRENT);
  if (raw === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    warnMigration('parse-error');
    return null;
  }
  if (
    parsed === null ||
    typeof parsed !== 'object' ||
    (parsed as { __v?: unknown }).__v !== 1
  ) {
    warnMigration((parsed as { __v?: unknown })?.__v);
    return null;
  }
  return parsed as CurrentState;
}

export function saveConfig(config: ProviderConfigState): void {
  if (!isBrowser()) return;
  // Immediate write per design K6 — provider config is not debounced.
  localStorage.setItem(STORAGE_KEY_CONFIG, JSON.stringify(config));
}

export function loadConfig(): ProviderConfigState | null {
  if (!isBrowser()) return null;
  const raw = localStorage.getItem(STORAGE_KEY_CONFIG);
  if (raw === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    warnMigration('parse-error');
    return null;
  }
  if (
    parsed === null ||
    typeof parsed !== 'object' ||
    (parsed as { __v?: unknown }).__v !== 1
  ) {
    warnMigration((parsed as { __v?: unknown })?.__v);
    return null;
  }
  return parsed as ProviderConfigState;
}
