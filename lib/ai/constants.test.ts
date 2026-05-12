import { describe, it, expect } from 'vitest';
import { AI_MAX_TOKENS } from './constants';

describe('lib/ai/constants — AI_MAX_TOKENS', () => {
  it('equals 8192 per design §5', () => {
    expect(AI_MAX_TOKENS).toBe(8192);
  });
});
