import { describe, it, expect } from 'vitest';
import { buildCsp } from './csp';

describe('buildCsp', () => {
  it('returns a single string containing the five A15 substrings in order', () => {
    const csp = buildCsp();
    expect(typeof csp).toBe('string');

    const required = [
      "script-src 'self'",
      "worker-src 'self' blob:",
      'frame-src https://embed.diagrams.net',
      "connect-src 'self'",
      'https://api.anthropic.com https://api.openai.com',
    ];

    let cursor = 0;
    for (const needle of required) {
      const idx = csp.indexOf(needle, cursor);
      expect(idx, `expected to find "${needle}" at or after offset ${cursor} in CSP: ${csp}`).toBeGreaterThanOrEqual(
        cursor,
      );
      cursor = idx + needle.length;
    }
  });
});
