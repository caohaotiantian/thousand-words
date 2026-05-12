/**
 * AI client dispatcher.
 *
 * Anchors:
 *  - Design §K4 — "The two body shapes are encoded as two separate functions
 *    in `lib/ai/anthropic.ts` and `lib/ai/openai.ts`, dispatched by a single
 *    switch in `lib/ai/client.ts`."
 *  - Design §D4 — public entry point used by the UI generation flow.
 */

import { callAnthropic } from './anthropic';
import { callOpenAI } from './openai';
import type { ProviderConfigState } from '../store';

export async function generateMermaid(
  config: ProviderConfigState,
  prompt: string,
): Promise<{ mermaid: string; type: string }> {
  switch (config.provider) {
    case 'anthropic':
      return callAnthropic(config, prompt);
    case 'openai':
      return callOpenAI(config, prompt);
  }
}
