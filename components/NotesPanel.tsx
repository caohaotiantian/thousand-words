'use client';

import type { ReactElement } from 'react';

/**
 * NotesPanel — surfaces the `notes: string[]` produced by every
 * converter run (design D14). Each entry corresponds to an
 * unsupported construct / dropped attribute / fallback emitted
 * during M→D or D→M conversion (design D7).
 *
 * Empty list collapses the panel entirely (returns `null`) so the
 * surrounding layout reclaims its space.
 */

export interface NotesPanelProps {
  notes: string[];
}

export function NotesPanel({ notes }: NotesPanelProps): ReactElement | null {
  if (notes.length === 0) return null;
  return (
    <details data-testid="notes-panel" className="flex flex-col gap-1 p-2">
      <summary>Conversion notes ({notes.length})</summary>
      <ul>
        {notes.map((note, idx) => (
          <li key={`${idx}-${note}`}>{note}</li>
        ))}
      </ul>
    </details>
  );
}
