import { describe, expect, it } from "vitest";
import {
  DEFAULT_PASSWORD_CHARSET,
  DEFAULT_PASSWORD_LENGTH,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  cyclePasswordCharset,
  cyclePasswordLength,
  generatePassword,
} from "./password.js";

const LOWER = /[a-z]/;
const UPPER = /[A-Z]/;
const DIGIT = /[0-9]/;
const SYMBOL = /[!@#$%^&*()\-_=+[\]{}|;:,.<>?]/;
const ALLOWED_ALL = /^[a-zA-Z0-9!@#$%^&*()\-_=+[\]{}|;:,.<>?]+$/;
const ALLOWED_ALNUM = /^[a-zA-Z0-9]+$/;
const ALLOWED_LETTERS = /^[a-zA-Z]+$/;
const ALLOWED_DIGITS = /^[0-9]+$/;

describe("generatePassword", () => {
  it("uses the default length, charset, and only allowed characters", () => {
    const password = generatePassword();
    expect(password).toHaveLength(DEFAULT_PASSWORD_LENGTH);
    expect(password).toMatch(ALLOWED_ALL);
    expect(DEFAULT_PASSWORD_CHARSET).toBe("all");
  });

  it("honors an explicit length", () => {
    expect(generatePassword(12)).toHaveLength(12);
    expect(generatePassword(32)).toHaveLength(32);
    expect(generatePassword(MAX_PASSWORD_LENGTH)).toHaveLength(MAX_PASSWORD_LENGTH);
  });

  it("includes every character class for the default charset", () => {
    for (let i = 0; i < 20; i += 1) {
      const password = generatePassword();
      expect(password).toMatch(LOWER);
      expect(password).toMatch(UPPER);
      expect(password).toMatch(DIGIT);
      expect(password).toMatch(SYMBOL);
    }
  });

  it("restricts alnum to letters and digits", () => {
    for (let i = 0; i < 20; i += 1) {
      const password = generatePassword(16, "alnum");
      expect(password).toHaveLength(16);
      expect(password).toMatch(ALLOWED_ALNUM);
      expect(password).toMatch(LOWER);
      expect(password).toMatch(UPPER);
      expect(password).toMatch(DIGIT);
      expect(password).not.toMatch(SYMBOL);
    }
  });

  it("restricts letters to A–z", () => {
    for (let i = 0; i < 20; i += 1) {
      const password = generatePassword(12, "letters");
      expect(password).toMatch(ALLOWED_LETTERS);
      expect(password).toMatch(LOWER);
      expect(password).toMatch(UPPER);
      expect(password).not.toMatch(DIGIT);
    }
  });

  it("restricts digits to 0–9", () => {
    for (let i = 0; i < 20; i += 1) {
      const password = generatePassword(12, "digits");
      expect(password).toMatch(ALLOWED_DIGITS);
    }
  });

  it("produces distinct values across calls", () => {
    const samples = new Set(Array.from({ length: 10 }, () => generatePassword()));
    expect(samples.size).toBeGreaterThan(1);
  });

  it("rejects lengths outside the allowed range", () => {
    expect(() => generatePassword(MIN_PASSWORD_LENGTH - 1)).toThrow(RangeError);
    expect(() => generatePassword(3.5)).toThrow(RangeError);
    expect(() => generatePassword(MAX_PASSWORD_LENGTH + 1)).toThrow(RangeError);
  });

  it("rejects an unknown charset", () => {
    expect(() => generatePassword(20, "emoji" as never)).toThrow(RangeError);
  });
});

describe("cyclePasswordLength", () => {
  it("steps through presets and wraps", () => {
    expect(cyclePasswordLength(20, 1)).toBe(24);
    expect(cyclePasswordLength(20, -1)).toBe(16);
    expect(cyclePasswordLength(64, 1)).toBe(12);
    expect(cyclePasswordLength(12, -1)).toBe(64);
  });

  it("falls back to the default when the current length is not a preset", () => {
    expect(cyclePasswordLength(19, 1)).toBe(24);
  });
});

describe("cyclePasswordCharset", () => {
  it("steps through charsets and wraps", () => {
    expect(cyclePasswordCharset("all", 1)).toBe("alnum");
    expect(cyclePasswordCharset("digits", 1)).toBe("all");
    expect(cyclePasswordCharset("all", -1)).toBe("digits");
  });
});
