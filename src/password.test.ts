import { describe, expect, it } from "vitest";
import { DEFAULT_PASSWORD_LENGTH, generatePassword } from "./password.js";

const LOWER = /[a-z]/;
const UPPER = /[A-Z]/;
const DIGIT = /[0-9]/;
const SYMBOL = /[!@#$%^&*()\-_=+[\]{}|;:,.<>?]/;
const ALLOWED = /^[a-zA-Z0-9!@#$%^&*()\-_=+[\]{}|;:,.<>?]+$/;

describe("generatePassword", () => {
  it("uses the default length and only allowed characters", () => {
    const password = generatePassword();
    expect(password).toHaveLength(DEFAULT_PASSWORD_LENGTH);
    expect(password).toMatch(ALLOWED);
  });

  it("honors an explicit length", () => {
    expect(generatePassword(12)).toHaveLength(12);
    expect(generatePassword(32)).toHaveLength(32);
  });

  it("includes every character class", () => {
    for (let i = 0; i < 20; i += 1) {
      const password = generatePassword();
      expect(password).toMatch(LOWER);
      expect(password).toMatch(UPPER);
      expect(password).toMatch(DIGIT);
      expect(password).toMatch(SYMBOL);
    }
  });

  it("produces distinct values across calls", () => {
    const samples = new Set(Array.from({ length: 10 }, () => generatePassword()));
    expect(samples.size).toBeGreaterThan(1);
  });

  it("rejects lengths below four", () => {
    expect(() => generatePassword(3)).toThrow(RangeError);
    expect(() => generatePassword(3.5)).toThrow(RangeError);
  });
});
