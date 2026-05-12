/**
 * Acceptance A12 — code-editor-path rows.
 *
 * For each chart-like Mermaid type AND the unknown sentinel
 * `flubdiagram`, the CodeFallback rendered DOM:
 *  - DOES NOT contain `iframe[src*='embed.diagrams.net']` (no canvas).
 *  - DOES contain a `<textarea data-testid='mermaid-code'>`.
 *  - DOES contain a `[data-testid='mermaid-preview']` host element.
 *
 * The preview element's *content* is intentionally not asserted; mermaid
 * render under jsdom is best-effort and the component falls back to an
 * error message on render failure.
 */
import { describe, expect, it, vi } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { CodeFallback } from './CodeFallback';

// Mermaid render under jsdom can be flaky; stub it to avoid asserting on
// the SVG contents. The component contract under test is the presence of
// the textarea and the preview host element, not the rendered SVG.
vi.mock('mermaid', () => ({
  default: {
    initialize: vi.fn(),
    render: vi.fn().mockResolvedValue({ svg: '<svg data-stub="1" />' }),
  },
}));

const CODE_EDITOR_TYPES = [
  'pie',
  'sankey-beta',
  'gantt',
  'xychart-beta',
  'quadrantChart',
  'journey',
  'timeline',
  'radar',
  'packet-beta',
  'requirementDiagram',
  'kanban',
  'flubdiagram',
] as const;

describe('CodeFallback (A12 code-editor-path rows)', () => {
  for (const type of CODE_EDITOR_TYPES) {
    it(`renders textarea + preview for diagramType='${type}' and no draw.io iframe`, () => {
      const { container } = render(
        <CodeFallback mermaid={`stub for ${type}`} onChange={() => {}} diagramType={type} />,
      );

      expect(container.querySelector("iframe[src*='embed.diagrams.net']")).toBeNull();
      expect(container.querySelector("textarea[data-testid='mermaid-code']")).not.toBeNull();
      expect(container.querySelector("[data-testid='mermaid-preview']")).not.toBeNull();

      cleanup();
    });
  }
});
