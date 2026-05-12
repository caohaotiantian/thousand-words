import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  saveCurrent,
  loadCurrent,
  saveConfig,
  loadConfig,
  type CurrentState,
  type ProviderConfigState,
} from './store';

const STORAGE_KEY_CURRENT = 'tw:current';
const STORAGE_KEY_CONFIG = 'tw:config';

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('lib/store — A11 invariants', () => {
  it('round-trips tw:current via saveCurrent/loadCurrent', () => {
    const state: CurrentState = {
      __v: 1,
      prompt: 'draw a flow',
      refs: [{ kind: 'paste', name: 'paste-1', text: 'hello' }],
      mermaid: 'flowchart TD\nA-->B',
      drawioXml: '<mxfile/>',
      diagramType: 'flowchart',
      filename: 'tw-20260512-1200',
      updatedAt: 1700000000000,
    };
    saveCurrent(state);
    // Advance through the debounce so the write commits.
    vi.advanceTimersByTime(400);
    expect(loadCurrent()).toEqual(state);
  });

  it('round-trips tw:config via saveConfig/loadConfig (immediate write)', () => {
    const config: ProviderConfigState = {
      __v: 1,
      provider: 'anthropic',
      baseUrl: 'https://example.test/v1',
      apiKey: 'sk-abc',
      model: 'claude-test',
    };
    saveConfig(config);
    // No debounce on config writes per design K6.
    expect(loadConfig()).toEqual(config);
  });

  it('debounces 5 rapid saveCurrent calls into a single localStorage.setItem write', () => {
    const setSpy = vi.spyOn(Storage.prototype, 'setItem');
    const base: CurrentState = {
      __v: 1,
      prompt: '',
      refs: [],
      mermaid: '',
      drawioXml: '',
      diagramType: '',
      filename: '',
      updatedAt: 0,
    };
    for (let i = 0; i < 5; i++) {
      saveCurrent({ ...base, prompt: `p${i}`, updatedAt: i });
    }
    // No write yet (debounce window still open).
    const currentWritesBefore = setSpy.mock.calls.filter(
      ([key]) => key === STORAGE_KEY_CURRENT,
    );
    expect(currentWritesBefore).toHaveLength(0);

    vi.advanceTimersByTime(350);

    const currentWritesAfter = setSpy.mock.calls.filter(
      ([key]) => key === STORAGE_KEY_CURRENT,
    );
    expect(currentWritesAfter).toHaveLength(1);
  });

  it('returns null and warns on tw:current schema mismatch', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    localStorage.setItem(
      STORAGE_KEY_CURRENT,
      JSON.stringify({ __v: 99, prompt: 'x' }),
    );
    expect(loadCurrent()).toBeNull();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toMatch(/tw:migration/);
  });

  it('returns null and warns on tw:config schema mismatch', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    localStorage.setItem(
      STORAGE_KEY_CONFIG,
      JSON.stringify({ __v: 99, provider: 'anthropic' }),
    );
    expect(loadConfig()).toBeNull();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toMatch(/tw:migration/);
  });
});
