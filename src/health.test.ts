import { describe, expect, it } from "vitest";
import {
  daysUntilExpiry,
  expiryWarning,
  parseExpiry,
  passwordBits,
  passwordHealth,
  passwordRating,
} from "./health.js";
import type { VaultEntry } from "./types.js";
import { addEntry, normalizeEntry, updateEntry } from "./vault.js";

const NOW = Date.parse("2026-12-06T00:00:00Z");
const RECENT = "2026-11-01T00:00:00Z";
const STRONG = "Xq7!vR2#mL9$wT4&";

function login(id: string, password: string, createdAt = RECENT, extra = {}): VaultEntry {
  return { type: "password", id, name: id, username: "", password, url: "", createdAt, ...extra };
}

describe("passwordBits", () => {
  it("scores length and variety", () => {
    expect(passwordBits("")).toBe(0);
    expect(passwordBits("password123")).toBeLessThan(60);
    expect(passwordBits(STRONG)).toBeGreaterThan(90);
  });
});

describe("passwordRating", () => {
  it("rates bad, okay and great", () => {
    expect(passwordRating("hunter2")).toBe("bad");
    expect(passwordRating("Abcdefgh1234")).toBe("okay");
    expect(passwordRating(STRONG)).toBe("great");
  });
});

describe("passwordHealth", () => {
  it("passes strong, unique, recent passwords and skips other types and empty passwords", () => {
    const entries: VaultEntry[] = [
      login("a", STRONG),
      login("empty", ""),
      { type: "note", id: "n", name: "n", body: "short", createdAt: "2000-01-01T00:00:00Z" },
    ];
    expect(passwordHealth(entries, NOW)).toEqual([]);
  });

  it("groups reused passwords by name", () => {
    const issues = passwordHealth(
      [login("a", STRONG), login("b", STRONG), login("c", STRONG), login("d", `${STRONG}x`)],
      NOW,
    );
    expect(issues.map((issue) => [issue.name, issue.reusedWith])).toEqual([
      ["a", ["b", "c"]],
      ["b", ["a", "c"]],
      ["c", ["a", "b"]],
    ]);
  });

  it("flags weak and old passwords, preferring passwordChangedAt", () => {
    const issues = passwordHealth(
      [
        login("weak", "hunter2"),
        login("old", `${STRONG}1`, "2025-01-01T00:00:00Z"),
        login("rotated", `${STRONG}2`, "2020-01-01T00:00:00Z", { passwordChangedAt: RECENT }),
      ],
      NOW,
    );
    expect(issues).toEqual([
      { id: "weak", name: "weak", reusedWith: [], weak: true },
      { id: "old", name: "old", reusedWith: [], weak: false, oldDays: 704 },
    ]);
  });

  it("never puts a password in the report", () => {
    const report = JSON.stringify(
      passwordHealth([login("a", "hunter2"), login("b", "hunter2")], NOW),
    );
    expect(report).not.toContain("hunter2");
  });
});

describe("API key expiry (TIM-182)", () => {
  // Local noon, so the test holds in any time zone.
  const now = new Date(2026, 11, 6, 12).getTime();
  const key = (id: string, expiresAt?: string): VaultEntry => ({
    type: "apiKey",
    id,
    name: id,
    key: "k",
    url: "",
    createdAt: RECENT,
    ...(expiresAt ? { expiresAt } : {}),
  });

  it("parses real dates only", () => {
    expect(parseExpiry(" 2027-03-31 ")).toBe("2027-03-31");
    expect(parseExpiry("2027-02-30")).toBeNull();
    expect(parseExpiry("31/03/2027")).toBeNull();
  });

  it("counts local days, with today still valid", () => {
    expect(daysUntilExpiry(key("a", "2026-12-06"), now)).toBe(0);
    expect(daysUntilExpiry(key("a", "2026-12-05"), now)).toBe(-1);
    expect(daysUntilExpiry(key("a", "2026-12-20"), now)).toBe(14);
    expect(daysUntilExpiry(key("a"), now)).toBeNull();
  });

  it("warns 14 days ahead and lists expired keys in the health check", () => {
    const entries = [
      key("old", "2026-12-01"),
      key("today", "2026-12-06"),
      key("soon", "2026-12-20"),
      key("later", "2026-12-21"),
      key("none"),
    ];
    expect(expiryWarning(entries, now)).toBe(
      "API key old expired, today expires today, soon expires in 14 days",
    );
    expect(expiryWarning([key("later", "2026-12-21")], now)).toBeNull();
    expect(passwordHealth(entries, now)).toEqual([
      { id: "old", name: "old", reusedWith: [], weak: false, expiredOn: "2026-12-01" },
    ]);
  });
});

describe("passwordChangedAt", () => {
  const session = {
    key: Buffer.alloc(32),
    kdf: { N: 16_384, r: 8, p: 1 },
    salt: "",
    payload: { entries: [] },
  };
  const fields = { type: "password" as const, name: "x", username: "u", password: "one", url: "" };

  it("is stamped only when the password changes and survives a reload", () => {
    const added = addEntry(session, fields);
    const id = added.payload.entries[0].id;
    const renamed = updateEntry(added, id, { ...fields, name: "y" });
    expect(renamed.payload.entries[0].passwordChangedAt).toBeUndefined();

    const changed = updateEntry(renamed, id, { ...fields, password: "two" });
    const stamp = changed.payload.entries[0].passwordChangedAt;
    expect(stamp).toEqual(expect.any(String));
    expect(
      updateEntry(changed, id, { ...fields, password: "two", name: "z" }).payload.entries[0]
        .passwordChangedAt,
    ).toBe(stamp);
    expect(
      normalizeEntry(JSON.parse(JSON.stringify(changed.payload.entries[0]))).passwordChangedAt,
    ).toBe(stamp);
  });
});
