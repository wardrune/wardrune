import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_IDLE_LOCK_MS, MAX_IDLE_LOCK_MS, idleLockMs } from "./idleLock.js";

describe("idleLockMs", () => {
  const previous = process.env.WARDRUNE_IDLE_LOCK_MS;

  afterEach(() => {
    if (previous === undefined) {
      delete process.env.WARDRUNE_IDLE_LOCK_MS;
    } else {
      process.env.WARDRUNE_IDLE_LOCK_MS = previous;
    }
  });

  it("defaults to five minutes when unset", () => {
    delete process.env.WARDRUNE_IDLE_LOCK_MS;
    expect(idleLockMs({})).toBe(DEFAULT_IDLE_LOCK_MS);
    expect(idleLockMs({})).toBe(300_000);
  });

  it("reads a positive WARDRUNE_IDLE_LOCK_MS override", () => {
    expect(idleLockMs({ WARDRUNE_IDLE_LOCK_MS: "3000" })).toBe(3000);
  });

  it("caps the override at one hour", () => {
    expect(idleLockMs({ WARDRUNE_IDLE_LOCK_MS: "3600000" })).toBe(MAX_IDLE_LOCK_MS);
    expect(idleLockMs({ WARDRUNE_IDLE_LOCK_MS: "99999999999" })).toBe(MAX_IDLE_LOCK_MS);
    expect(idleLockMs({ WARDRUNE_IDLE_LOCK_MS: "Infinity" })).toBe(DEFAULT_IDLE_LOCK_MS);
  });

  it("falls back for empty, non-numeric, or non-positive values", () => {
    expect(idleLockMs({ WARDRUNE_IDLE_LOCK_MS: "" })).toBe(DEFAULT_IDLE_LOCK_MS);
    expect(idleLockMs({ WARDRUNE_IDLE_LOCK_MS: "nope" })).toBe(DEFAULT_IDLE_LOCK_MS);
    expect(idleLockMs({ WARDRUNE_IDLE_LOCK_MS: "0" })).toBe(DEFAULT_IDLE_LOCK_MS);
    expect(idleLockMs({ WARDRUNE_IDLE_LOCK_MS: "-1" })).toBe(DEFAULT_IDLE_LOCK_MS);
  });
});
