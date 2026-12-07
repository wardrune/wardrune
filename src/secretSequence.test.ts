import { describe, expect, it } from "vitest";
import {
  DEFAULT_SEQUENCE,
  advance,
  arrowsOf,
  formatSequence,
  parseSequence,
  sequenceProblem,
} from "./secretSequence.js";

const KEYS = ["up", "up", "down", "down", "left", "right", "left", "right", "b", "a"];
const SEQUENCE_LENGTH = KEYS.length;
const ARROWS = arrowsOf(KEYS);

function feed(keys: string[], sequence: readonly string[] = DEFAULT_SEQUENCE): number[] {
  let history: string[] = [];
  return keys.map((key) => {
    const step = advance(history, key, sequence);
    history = step.history;
    return step.progress;
  });
}

describe("secret sequence", () => {
  it("completes on the full sequence and resets after", () => {
    const progress = feed([...KEYS, "a"]);
    expect(progress.slice(0, SEQUENCE_LENGTH)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(progress[SEQUENCE_LENGTH]).toBe(0);
  });

  it("tolerates extra leading ups and resets on one wrong key", () => {
    expect(feed(["up", ...KEYS]).at(-1)).toBe(SEQUENCE_LENGTH);
    expect(feed([...KEYS.slice(0, 5), "down", ...KEYS.slice(5)]).at(-1)).toBeLessThan(ARROWS);
  });

  it("never gets past the arrows during normal list use", () => {
    const typing = [
      "down",
      "down",
      "up",
      "\r",
      "a",
      "b",
      "/",
      "g",
      "i",
      "t",
      "up",
      "down",
      "b",
      "a",
    ];
    expect(Math.max(...feed(typing))).toBeLessThanOrEqual(ARROWS);
    expect(feed(typing).at(-1)).toBe(0);
  });

  it("matches a custom sequence and not the default", () => {
    const custom = ["left", "left", "up", "right", "down", "down", "x"];
    expect(feed(custom, custom).at(-1)).toBe(custom.length);
    expect(Math.max(...feed(KEYS, custom))).toBeLessThan(custom.length);
    expect(arrowsOf(custom)).toBe(6);
  });

  it("rejects sequences normal list use could trigger", () => {
    expect(sequenceProblem([...KEYS.slice(0, 8), "z"])).toBeNull();
    expect(sequenceProblem(["up", "up", "left", "x"])).toMatch(/at least 6/);
    expect(sequenceProblem(["up", "down", "up", "down", "up", "down"])).toMatch(/← or →/);
    expect(sequenceProblem(["up", "up", "left", "left", "up", "up", "a", "up"])).toMatch(/after/);
    expect(sequenceProblem([...KEYS.slice(0, 8), "a", "b", "c", "d", "e"])).toMatch(/At most/);
    expect(sequenceProblem([...KEYS.slice(0, 8), "Q"])).toMatch(/after/);
    expect(sequenceProblem(DEFAULT_SEQUENCE)).toMatch(/built-in/);
  });

  it("parses only valid stored sequences", () => {
    expect(parseSequence([...KEYS.slice(0, 8), "z"])).toEqual([...KEYS.slice(0, 8), "z"]);
    expect(parseSequence(KEYS)).toBeUndefined();
    expect(parseSequence(["up"])).toBeUndefined();
    expect(parseSequence("up up")).toBeUndefined();
    expect(parseSequence([1, 2])).toBeUndefined();
  });

  it("shows arrows as symbols", () => {
    expect(formatSequence(KEYS)).toBe("↑ ↑ ↓ ↓ ← → ← → b a");
  });
});
