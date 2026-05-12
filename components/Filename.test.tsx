/**
 * Phase 8 T8.1 — Filename component (A13).
 *
 * Coverage:
 *  - Default value matches `^tw-\d{8}-\d{4}$` constructed from local time
 *    (Date stubbed to a fixed instant).
 *  - Sanitization strips characters outside `[A-Za-z0-9._-]`; pass-through
 *    inputs are preserved; leading/trailing whitespace is stripped; a
 *    fully-sanitized-empty result restores the default.
 *  - User edits persist to `tw:current.filename` after a 350ms debounce
 *    (asserted by `saveCurrent` spy).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState, type ReactElement } from 'react';
import { Filename, makeDefaultFilename } from './Filename';
import * as store from '@/lib/store';

// Fixed instant: 2026-05-12 14:07 local time.
// Using a Date constructor with discrete y/m/d/h/min args yields a Date
// pinned to the runner's local timezone, so the local-time getters
// (`getFullYear`, `getMonth`, …) return exactly these values regardless
// of the host TZ. That makes the assertion stable on any developer
// machine and in CI.
const FIXED = new Date(2026, 4, 12, 14, 7, 0, 0); // months are 0-indexed
const EXPECTED_DEFAULT = 'tw-20260512-1407';

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
  vi.setSystemTime(FIXED);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('makeDefaultFilename', () => {
  it('formats local time as tw-YYYYMMDD-HHmm', () => {
    expect(makeDefaultFilename(FIXED)).toBe(EXPECTED_DEFAULT);
    // Zero-padded month/day/hour/minute.
    const padded = new Date(2026, 0, 1, 3, 5, 0, 0);
    expect(makeDefaultFilename(padded)).toBe('tw-20260101-0305');
  });

  it('produced default matches A13 regex', () => {
    expect(makeDefaultFilename(FIXED)).toMatch(/^tw-\d{8}-\d{4}$/);
  });
});

describe('components/Filename — A13 rows', () => {
  function Harness({ initial }: { initial: string }): ReactElement {
    // Tracks the current value the way app/page.tsx will in Phase 9: the
    // parent owns the state and the component is a controlled input.
    const [value, setValue] = useState(initial);
    return <Filename value={value} onChange={setValue} />;
  }

  it('renders the default value when initialised with makeDefaultFilename(now)', () => {
    render(<Harness initial={makeDefaultFilename(FIXED)} />);
    const input = screen.getByLabelText(/filename/i) as HTMLInputElement;
    expect(input.value).toBe(EXPECTED_DEFAULT);
    expect(input.value).toMatch(/^tw-\d{8}-\d{4}$/);
  });

  it("sanitises 'bad/name!' to 'badname' (strips chars outside [A-Za-z0-9._-])", () => {
    render(<Harness initial={EXPECTED_DEFAULT} />);
    const input = screen.getByLabelText(/filename/i) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'bad/name!' } });
    expect(input.value).toBe('badname');
  });

  it("passes 'a.b-c_1' through unchanged", () => {
    render(<Harness initial={EXPECTED_DEFAULT} />);
    const input = screen.getByLabelText(/filename/i) as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'a.b-c_1' } });
    expect(input.value).toBe('a.b-c_1');
  });

  it('strips leading/trailing whitespace', () => {
    render(<Harness initial={EXPECTED_DEFAULT} />);
    const input = screen.getByLabelText(/filename/i) as HTMLInputElement;
    fireEvent.change(input, { target: { value: '  abc  ' } });
    expect(input.value).toBe('abc');
  });

  it("restores the default when the sanitised input is empty (e.g. '   /// ')", () => {
    render(<Harness initial={EXPECTED_DEFAULT} />);
    const input = screen.getByLabelText(/filename/i) as HTMLInputElement;
    fireEvent.change(input, { target: { value: '   /// ' } });
    expect(input.value).toBe(EXPECTED_DEFAULT);
  });

  it('persists to tw:current.filename after a 350ms debounce', () => {
    const saveSpy = vi.spyOn(store, 'saveCurrent').mockImplementation(() => {});
    render(<Harness initial={EXPECTED_DEFAULT} />);
    const input = screen.getByLabelText(/filename/i) as HTMLInputElement;

    fireEvent.change(input, { target: { value: 'my-diagram' } });

    // No write yet — debounce window still open.
    expect(saveSpy).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(350);
    });

    expect(saveSpy).toHaveBeenCalledTimes(1);
    expect(saveSpy.mock.calls[0][0]).toEqual(
      expect.objectContaining({ __v: 1, filename: 'my-diagram' }),
    );
  });
});
