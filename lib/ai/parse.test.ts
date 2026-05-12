import { describe, it, expect } from 'vitest';
import { parseFencedMermaid } from './parse';

describe('lib/ai/parse — parseFencedMermaid (design §K7)', () => {
  it('extracts a bare fenced mermaid block', () => {
    const input = '```mermaid\nflowchart TD\nA-->B\n```';
    expect(parseFencedMermaid(input)).toEqual({
      mermaid: 'flowchart TD\nA-->B',
      type: 'flowchart',
    });
  });

  it('extracts the block when surrounded by prose', () => {
    const input =
      'Here is the diagram:\n\n```mermaid\nsequenceDiagram\nA->>B: x\n```\n\nLet me know if…';
    expect(parseFencedMermaid(input)).toEqual({
      mermaid: 'sequenceDiagram\nA->>B: x',
      type: 'sequenceDiagram',
    });
  });

  it('returns the first block when multiple fenced mermaid blocks exist', () => {
    const input =
      '```mermaid\nflowchart TD\nA-->B\n```\n\nand also:\n\n```mermaid\nclassDiagram\nclass C\n```';
    expect(parseFencedMermaid(input)).toEqual({
      mermaid: 'flowchart TD\nA-->B',
      type: 'flowchart',
    });
  });

  it('skips leading blank lines inside the block when deriving the type', () => {
    const input = '```mermaid\n\n\nstateDiagram-v2\n[*] --> S1\n```';
    expect(parseFencedMermaid(input)).toEqual({
      mermaid: '\n\nstateDiagram-v2\n[*] --> S1',
      type: 'stateDiagram-v2',
    });
  });

  it('returns null when there is no fenced block', () => {
    expect(parseFencedMermaid('just prose, no code')).toBeNull();
  });

  it('returns null when the fence language is not mermaid', () => {
    expect(parseFencedMermaid('```js\nconsole.log(1)\n```')).toBeNull();
  });
});
