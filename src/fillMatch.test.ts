import { describe, expect, it } from "vitest";
import { matchEntries, originKey } from "./fillMatch.js";
import type { VaultEntry } from "./types.js";

function login(url: string, name = url): VaultEntry {
  return {
    type: "password",
    name,
    username: "me",
    password: "pw",
    url,
    id: name,
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}

describe("originKey", () => {
  it("normalizes scheme, www, path and default port", () => {
    expect(originKey("https://www.GitHub.com/login?x=1")).toBe("https://github.com");
    expect(originKey("github.com")).toBe("https://github.com");
    expect(originKey("https://github.com:443/")).toBe("https://github.com");
    expect(originKey("http://localhost:8080/a")).toBe("http://localhost:8080");
    expect(originKey("localhost:3000")).toBe("https://localhost:3000");
  });

  it("puts IDN hosts in punycode", () => {
    expect(originKey("https://аpple.com")).toBe("https://xn--pple-43d.com");
  });

  it("rejects non-web URLs and empty text", () => {
    expect(originKey("")).toBeNull();
    expect(originKey("javascript:alert(1)")).toBeNull();
    expect(originKey("file:///etc/passwd")).toBeNull();
    expect(originKey("chrome-extension://abc/")).toBeNull();
  });
});

describe("matchEntries", () => {
  const entries: VaultEntry[] = [
    login("https://github.com/login", "gh"),
    login("example.com", "ex"),
    login("http://intranet.local", "intra"),
    login("", "blank"),
    { type: "apiKey", name: "key", key: "k", url: "https://github.com", id: "k", createdAt: "x" },
  ];
  const names = (url: string) => matchEntries(entries, url).map((entry) => entry.name);

  it("matches the same origin, with or without www", () => {
    expect(names("https://github.com/settings")).toEqual(["gh"]);
    expect(names("https://www.github.com/")).toEqual(["gh"]);
    expect(names("https://example.com/")).toEqual(["ex"]);
  });

  it("never matches subdomains, lookalikes, other ports or schemes", () => {
    expect(names("https://evil.github.com/")).toEqual([]);
    expect(names("https://github.com.evil.io/")).toEqual([]);
    expect(names("https://githuh.com/")).toEqual([]);
    expect(names("https://ɡithub.com/")).toEqual([]);
    expect(names("https://github.com:8443/")).toEqual([]);
    expect(names("http://github.com/")).toEqual([]);
    expect(names("https://intranet.local/")).toEqual([]);
    expect(names("http://intranet.local/")).toEqual(["intra"]);
  });

  it("ignores non-password entries and unusable page URLs", () => {
    expect(names("about:blank")).toEqual([]);
    expect(names("example.com")).toEqual([]);
    expect(names("data:text/html,<form>")).toEqual([]);
    expect(matchEntries([entries[4]], "https://github.com")).toEqual([]);
  });
});
