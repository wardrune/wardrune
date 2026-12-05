import { describe, expect, it } from "vitest";
import { formatTags, parseTags } from "./tags.js";

describe("parseTags", () => {
  it("trims, lowercases, and de-duplicates, keeping the first spelling's place", () => {
    expect(parseTags(" Work, Banking, work , , banking ")).toEqual(["work", "banking"]);
  });

  it("returns nothing for empty input", () => {
    expect(parseTags("")).toEqual([]);
    expect(parseTags(" , , ")).toEqual([]);
  });
});

describe("formatTags", () => {
  it("joins stored tags for the form and treats none as empty", () => {
    expect(formatTags(["work", "banking"])).toBe("work, banking");
    expect(formatTags(undefined)).toBe("");
    expect(formatTags([])).toBe("");
  });
});
