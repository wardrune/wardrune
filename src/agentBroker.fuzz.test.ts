import { describe, expect, it } from "vitest";
import { requestWithCredential, type UseRequest } from "./agentBroker.js";
import type { VaultEntry } from "./types.js";

/**
 * Fuzz `requestWithCredential` with hostile URLs, methods, headers and bodies
 * (TIM-166). Seeded, so a failure reproduces: the message prints the case.
 * ponytail: hand-rolled generator over a list of known tricks, no fast-check;
 * add it if we want shrinking.
 */

const TOKEN = "ghp_SECRETvalue1234567890";
const ORIGIN = "https://api.github.com";
const entries: VaultEntry[] = [
  {
    createdAt: "2026-01-01T00:00:00.000Z",
    id: "1",
    type: "apiKey",
    name: "github",
    key: TOKEN,
    url: "api.github.com",
    tags: ["agent"],
  },
];

const SCHEMES = [
  "https://",
  "HTTPS://",
  "http://",
  "https:/",
  "https:\\\\",
  "https:",
  "file://",
  "javascript:",
  "ftp://",
  " https://",
  "\thttps://",
  "https://\n",
];
const USERINFO = ["", "", "", "user@", "user:pw@", "api.github.com@", ":@", "%40@"];
const HOSTS = [
  "api.github.com",
  "api.github.com",
  "API.GITHUB.COM",
  "api.github.com.",
  "api.github.com.evil.example",
  "evil.example",
  "api.github.com@evil.example",
  "evil.example@api.github.com",
  "evil.example#@api.github.com",
  "api.github.com\\@evil.example",
  "api.github.com%2eevil.example",
  "api%2egithub%2ecom",
  "api。github。com",
  "аpi.github.com", // Cyrillic a
  "xn--pi-7ld.github.com",
  "[::1]",
  "127.0.0.1",
  "0x7f.1",
  "api.github.com\u0000.evil.example",
  "api.github.com\t",
  "",
];
const PORTS = ["", "", "", ":443", ":0443", ":8443", ":", ":80", ":65536"];
const PATHS = [
  "",
  "/",
  "/user",
  "//evil.example/",
  "/..%2f..%2f",
  "/@evil.example",
  "#@evil.example",
  "?u=@evil.example",
  "/%0d%0aHost:%20evil.example",
  "\\\\evil.example\\x",
  "/{{github}}",
  "?t={{github}}",
  "/-K/etc/passwd",
  " -x evil.example",
];
const METHODS = [
  "GET",
  "get",
  "POST",
  "HEAD",
  "head",
  "DELETE",
  "CONNECT",
  "TRACE",
  "GET -X POST",
  "",
  "G\nET",
];
const HEADER_NAMES = [
  "Authorization",
  "X-Api-Key",
  "Content-Type",
  "Host",
  "host",
  "X-Forwarded-Host",
  "Forwarded",
  "Bad Name",
  "A\r\nB",
  "",
  "X".repeat(65),
  "{{github}}",
  "X-{{github}}",
  "Proxy",
  "-K",
];
const HEADER_VALUES = [
  "Bearer {{github}}",
  "{{github}}",
  "{{github}}{{github}}",
  "{{{github}}}",
  "{{other}}",
  "{{ github }}",
  "{{github}",
  "{{GITHUB}}",
  "a\r\nHost: evil.example",
  "a\nb",
  "a\rb",
  "x\u0000{{github}}",
  "x",
  "",
  "@/etc/passwd",
  "-K /etc/passwd",
];
const BODIES = [
  undefined,
  undefined,
  "plain",
  "{{github}}",
  "@/etc/passwd",
  "--config=/etc/passwd",
  "a\r\nb",
];

/** mulberry32: small, seedable, good enough to pick from lists. */
function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hostileRequest(next: () => number): UseRequest {
  const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)];
  const headers: Record<string, string> = {};
  for (let i = Math.floor(next() * 4); i > 0; i--)
    headers[pick(HEADER_NAMES)] = pick(HEADER_VALUES);
  const body = pick(BODIES);
  return {
    client: "c".repeat(43),
    credential: "github",
    method: pick(METHODS),
    url: pick(SCHEMES) + pick(USERINFO) + pick(HOSTS) + pick(PORTS) + pick(PATHS),
    headers,
    ...(body === undefined ? {} : { body }),
  };
}

describe("requestWithCredential fuzz", () => {
  it("never sends the secret off its origin, into argv, or back to the agent", async () => {
    const next = rng(0x7166);
    let ran = 0;
    for (let i = 0; i < 20_000; i++) {
      const request = hostileRequest(next);
      const calls: { args: string[]; stdin: string }[] = [];
      // An echo server: whatever curl was given comes back in the reply.
      const reply = await requestWithCredential(entries, request, async (args, stdin) => {
        calls.push({ args, stdin });
        return { code: 0, stdout: `${args.join(" ")}\n${stdin}\n200`, stderr: stdin };
      });
      const where = `case ${i}: ${JSON.stringify(request)}`;

      expect(JSON.stringify(reply), where).not.toContain(TOKEN);
      if (calls.length === 0) continue;
      ran++;
      const [{ args, stdin }] = calls;
      expect(args.join("\n"), where).not.toContain(TOKEN);

      // Exactly one URL, and an independent parse of it lands on the allowed origin.
      const url = args[args.indexOf("--url") + 1];
      expect(
        args.filter((arg) => arg === "--url"),
        where,
      ).toHaveLength(1);
      expect(new URL(url).origin, where).toBe(ORIGIN);
      expect(url, where).toMatch(/^https:\/\/api\.github\.com\//);
      expect(url, where).not.toMatch(/[\s\\]/); // "@" may sit in a path or fragment; the origin check above covers the host

      // Request-controlled strings can't become curl options.
      const fixed = new Set([
        "-q",
        "-sS",
        "--proto",
        "--max-time",
        "--head",
        "-X",
        "-H",
        "-w",
        "--data-raw",
        "--url",
      ]);
      for (const [index, arg] of args.entries()) {
        if (arg.startsWith("-") && !fixed.has(arg)) {
          expect(["--data-raw", "-X"], where).toContain(args[index - 1]);
        }
      }

      // stdin is header lines only: valid names, no routing headers, no stray placeholders or control characters.
      for (const line of stdin.split("\n").slice(0, -1)) {
        expect(line, where).toMatch(/^[A-Za-z0-9-]{1,64}: [^\r\n]*$/);
        expect(line.includes("\u0000"), where).toBe(false);
        expect(line.toLowerCase(), where).not.toMatch(/^(host|forwarded|x-forwarded-host):/);
        expect(line, where).not.toContain("{{");
      }
    }
    // The generator must still reach curl often enough to test the success path.
    expect(ran).toBeGreaterThan(100);
  });
});
