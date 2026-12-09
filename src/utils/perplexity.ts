import type { Segment } from "./segments";

type Logprobs = (number | null | undefined)[];

/**
 * Surprisal of each segment in bits: -log2 of the probability the model gave
 * its tokens. `null` where a token has no score (the first token never does).
 */
export function segmentSurprisals(
  segments: Segment[],
  logprobs: Logprobs
): (number | null)[] {
  return segments.map((segment) => {
    let sum = 0;
    for (const { idx } of segment.tokens) {
      const logprob = logprobs[idx];
      if (logprob == null) return null;
      sum += logprob;
    }
    return -sum / Math.LN2;
  });
}

/** exp(-mean log-probability) over the scored tokens; `null` if there are none. */
export function perplexity(logprobs: Logprobs): number | null {
  const scored = logprobs.filter((x): x is number => x != null);
  if (scored.length === 0) return null;
  return Math.exp(-scored.reduce((sum, x) => sum + x, 0) / scored.length);
}

/** Green when the token was expected, through yellow, to red at 10+ bits. */
export function surprisalColor(bits: number): string {
  const hue = 120 * (1 - Math.min(Math.max(bits, 0) / 10, 1));
  return `hsl(${hue.toFixed(0)} 85% 80%)`;
}
