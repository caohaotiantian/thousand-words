'use client';

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  type ChangeEvent,
  type ReactElement,
} from 'react';
import { loadCurrent, saveCurrent, type CurrentState } from '@/lib/store';

/**
 * Filename input (design D8, §K8, acceptance A13).
 *
 * Controlled component: parent owns the value and the onChange callback.
 * Sanitization (strip chars outside `[A-Za-z0-9._-]`; strip leading/trailing
 * whitespace; empty result restores default) runs inside `onChange` so the
 * parent only ever receives sanitised text.
 *
 * Persistence: writes the filename to `tw:current.filename` via
 * `saveCurrent` on a 350ms debounce. The full `CurrentState` shape is
 * preserved by reading the existing `tw:current` (when present) and
 * merging the new filename — design K6 mandates a single
 * `__v: 1`-shaped record.
 */

const FILENAME_DEBOUNCE_MS = 350;
const ALLOWED_RE = /[^A-Za-z0-9._-]/g;

/** Zero-pad a non-negative integer to `width` digits. */
function pad(n: number, width: number): string {
  return n.toString().padStart(width, '0');
}

/**
 * Compute the A13 default filename `tw-YYYYMMDD-HHmm` using the *local*
 * timezone of `now`. Exported so the parent (app/page.tsx in Phase 9)
 * can seed the controlled `value` on mount.
 */
export function makeDefaultFilename(now: Date): string {
  const y = pad(now.getFullYear(), 4);
  const m = pad(now.getMonth() + 1, 2);
  const d = pad(now.getDate(), 2);
  const hh = pad(now.getHours(), 2);
  const mm = pad(now.getMinutes(), 2);
  return `tw-${y}${m}${d}-${hh}${mm}`;
}

/**
 * Apply the A13 sanitisation rules. Returns the default filename when the
 * fully-stripped result is empty.
 */
function sanitise(raw: string, defaultName: string): string {
  const trimmed = raw.trim();
  const stripped = trimmed.replace(ALLOWED_RE, '');
  if (stripped === '') return defaultName;
  return stripped;
}

export interface FilenameProps {
  value: string;
  onChange: (v: string) => void;
}

export function Filename({ value, onChange }: FilenameProps): ReactElement {
  const inputId = useId();

  // The default used by the empty-restore branch is whatever the parent
  // initially set as `value` if it matches the default pattern. We
  // compute a fresh default at sanitise-time using `new Date()` so the
  // result stays in sync with the user's wall clock — A13 only asserts
  // the *format*, not equality with the mount-time default.
  const computeDefault = useCallback((): string => makeDefaultFilename(new Date()), []);

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleChange = (e: ChangeEvent<HTMLInputElement>): void => {
    const next = sanitise(e.target.value, computeDefault());
    onChange(next);
  };

  // Debounced persistence to `tw:current.filename`. Each `value` change
  // resets the timer; the most-recent value wins.
  useEffect(() => {
    if (debounceRef.current !== null) {
      clearTimeout(debounceRef.current);
    }
    debounceRef.current = setTimeout(() => {
      debounceRef.current = null;
      const existing = loadCurrent();
      const merged: CurrentState =
        existing !== null
          ? { ...existing, filename: value, updatedAt: Date.now() }
          : {
              __v: 1,
              prompt: '',
              refs: [],
              mermaid: '',
              drawioXml: '',
              diagramType: '',
              filename: value,
              updatedAt: Date.now(),
            };
      saveCurrent(merged);
    }, FILENAME_DEBOUNCE_MS);

    return () => {
      if (debounceRef.current !== null) {
        clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
    };
  }, [value]);

  return (
    <label htmlFor={inputId} className="flex flex-col gap-1">
      <span>Filename</span>
      <input
        id={inputId}
        type="text"
        data-testid="filename-input"
        value={value}
        onChange={handleChange}
      />
    </label>
  );
}
