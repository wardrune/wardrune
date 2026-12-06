import { describe, expect, it } from "vitest";
import { ARROWS, SEQUENCE_LENGTH, advance } from "./secretSequence.js";

const KEYS = ["up", "up", "down", "down", "left", "right", "left", "right", "b", "a"];

function feed(keys: string[]): number[] {
  let history: string[] = [];
  return keys.map((key) => {
    const step = advance(history, key);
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
});
