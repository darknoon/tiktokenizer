import { describe, it, expect } from "vitest";
import {
  keepPrefix,
  perplexity,
  segmentSurprisals,
  surprisalColor,
} from "./perplexity";

const segment = (text: string, ...idxs: number[]) => ({
  text,
  tokens: idxs.map((idx) => ({ id: 100 + idx, idx })),
});

describe("segmentSurprisals", () => {
  it("converts log-probabilities to bits", () => {
    const segments = [segment("a", 0), segment("b", 1), segment("c", 2)];
    const bits = segmentSurprisals(segments, [
      null,
      Math.log(0.5),
      Math.log(0.125),
    ]);
    expect(bits[0]).toBeNull();
    expect(bits[1]).toBeCloseTo(1);
    expect(bits[2]).toBeCloseTo(3);
  });

  it("sums the tokens of a multi-token segment", () => {
    const bits = segmentSurprisals(
      [segment("a", 0), segment("é", 1, 2)],
      [null, Math.log(0.5), Math.log(0.25)]
    );
    expect(bits[1]).toBeCloseTo(3);
  });

  it("is null when any token of the segment is unscored or missing", () => {
    expect(segmentSurprisals([segment("ab", 0, 1)], [null, -1])).toEqual([
      null,
    ]);
    expect(segmentSurprisals([segment("a", 0), segment("b", 1)], [-1])).toEqual(
      [1 / Math.LN2, null]
    );
  });
});

describe("perplexity", () => {
  it("is exp of the mean negative log-probability, skipping nulls", () => {
    expect(perplexity([null, Math.log(0.5), Math.log(0.125)])).toBeCloseTo(4);
    expect(perplexity([Math.log(0.1), null])).toBeCloseTo(10);
  });

  it("is null without any scored token", () => {
    expect(perplexity([])).toBeNull();
    expect(perplexity([null])).toBeNull();
  });
});

describe("surprisalColor", () => {
  it("runs from green to red, clamped at 10 bits", () => {
    expect(surprisalColor(0)).toBe("hsl(120 85% 80%)");
    expect(surprisalColor(5)).toBe("hsl(60 85% 80%)");
    expect(surprisalColor(10)).toBe("hsl(0 85% 80%)");
    expect(surprisalColor(40)).toBe(surprisalColor(10));
    expect(surprisalColor(-0.001)).toBe(surprisalColor(0));
  });
});

describe("keepPrefix", () => {
  const old = [null, -1, -2, -3];

  it("keeps scores up to the first changed token", () => {
    expect(keepPrefix([5, 6, 7, 8], old, [5, 6, 9, 8, 4])).toEqual([
      null,
      -1,
      null,
      null,
      null,
    ]);
  });

  it("keeps everything when tokens are only appended or removed at the end", () => {
    expect(keepPrefix([5, 6, 7, 8], old, [5, 6, 7, 8, 9])).toEqual([
      ...old,
      null,
    ]);
    expect(keepPrefix([5, 6, 7, 8], old, [5, 6])).toEqual([null, -1]);
  });

  it("keeps nothing when the first token changes", () => {
    expect(keepPrefix([5, 6, 7, 8], old, [1, 6, 7, 8])).toEqual([
      null,
      null,
      null,
      null,
    ]);
  });
});
