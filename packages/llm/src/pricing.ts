import type { Usage } from './types.js';

/** USD per one million tokens. */
interface Price {
  input: number;
  output: number;
}

/**
 * Approximate public list prices, matched by model-id prefix (longest prefix wins).
 * These are estimates for cost tracking only; provider invoices are authoritative.
 */
const PRICES: Array<[prefix: string, price: Price]> = [
  ['gpt-4o-mini', { input: 0.15, output: 0.6 }],
  ['gpt-4o', { input: 2.5, output: 10 }],
  ['gpt-4.1-nano', { input: 0.1, output: 0.4 }],
  ['gpt-4.1-mini', { input: 0.4, output: 1.6 }],
  ['gpt-4.1', { input: 2, output: 8 }],
  ['claude-3-5-haiku', { input: 0.8, output: 4 }],
  ['claude-3-5-sonnet', { input: 3, output: 15 }],
  ['claude-3-7-sonnet', { input: 3, output: 15 }],
  ['claude-sonnet-4', { input: 3, output: 15 }],
  ['claude-opus-4', { input: 15, output: 75 }],
];

export function priceFor(model: string | undefined): Price | undefined {
  if (!model) return undefined;
  const id = model.toLowerCase();
  let best: [string, Price] | undefined;
  for (const entry of PRICES) {
    if (id.startsWith(entry[0]) && (!best || entry[0].length > best[0].length)) best = entry;
  }
  return best?.[1];
}

/** Returns the estimated cost in USD, or null when the model has no known price (or is local). */
export function estimateCostUsd(model: string | undefined, usage: Usage): number | null {
  const price = priceFor(model);
  if (!price) return null;
  const cost = (usage.inputTokens * price.input + usage.outputTokens * price.output) / 1_000_000;
  return Math.round(cost * 1e6) / 1e6;
}
