/**
 * AI client constants.
 *
 * Anchors:
 *  - Design §5 — `AI_MAX_TOKENS = 8192`.
 *  - Design §K4 — referenced in the literal request shapes for both providers.
 *  - Design §K7a — referenced in the truncation policy.
 */

export const AI_MAX_TOKENS = 8192 as const;
