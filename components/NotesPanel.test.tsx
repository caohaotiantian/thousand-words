/**
 * Phase 8 T8.5 — NotesPanel (design D14).
 *
 * Invariant under test: every note text appears in the rendered DOM,
 * exactly once each, inside `<li>` elements, in the order provided.
 * With `notes={[]}` the panel renders nothing (returns `null`).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { NotesPanel } from './NotesPanel';

afterEach(() => {
  cleanup();
});

describe('components/NotesPanel (D14)', () => {
  it('renders one <li> per note, in order, each text appearing exactly once', () => {
    const notes = ['unsupported shape: hexagon', 'edge style dropped: dashed'];
    const { container } = render(<NotesPanel notes={notes} />);

    const items = Array.from(container.querySelectorAll('li'));
    expect(items).toHaveLength(notes.length);
    expect(items.map((li) => li.textContent)).toEqual(notes);

    // Each literal appears exactly once in the panel text.
    const fullText = container.textContent ?? '';
    for (const note of notes) {
      const occurrences = fullText.split(note).length - 1;
      expect(occurrences).toBe(1);
    }
  });

  it("returns null when notes is empty (no panel root rendered)", () => {
    const { container } = render(<NotesPanel notes={[]} />);
    expect(container.querySelector('[data-testid="notes-panel"]')).toBeNull();
    // And: container has no rendered children at all.
    expect(container.firstChild).toBeNull();
    // Defensive: queryByRole returns nothing.
    expect(screen.queryByRole('list')).toBeNull();
  });
});
