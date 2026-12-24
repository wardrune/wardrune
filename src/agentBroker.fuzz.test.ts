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

  it("fills and redacts only the named credential, whatever the names look like (TIM-169)", async () => {
    // Names that contain each other, differ only in case, or have regex and brace characters.
    // Every secret is distinct and none contains another, so a leak shows up as a substring.
    const named: [string, string, string][] = [
      ["github", "api.github.com", "SECRET-github-0001"],
      ["git", "api.github.com", "SECRET-git-000002"],
      ["GitHub", "api.github.com", "SECRET-GitHub-003"],
      ["a.b", "api.github.com", "SECRET-adotb-0004"],
      ["x}}y", "api.github.com", "SECRET-braces-005"],
      ["$1", "api.github.com", "SECRET-dollar-006"],
      ["[0]", "api.github.com", "SECRET-bracket-07"],
      ["a{{b", "api.github.com", "SECRET-openbr-008"],
      ["other", "api.example.com", "SECRET-other-0009"],
      ["dup", "api.github.com", "SECRET-dup-one-10"],
      ["dup", "api.github.com", "SECRET-dup-two-11"],
    ];
    const many: VaultEntry[] = named.map(([name, url, key], index) => ({
      createdAt: "2026-01-01T00:00:00.000Z",
      id: `m${index}`,
      type: "apiKey",
      name,
      key,
      url,
      tags: ["agent"],
    }));
    const secrets = named.map(([, , key]) => key);
    const names = [...new Set(named.map(([name]) => name)), "missing", "GITHUB", "git ", ""];
    const URLS = [
      "https://api.github.com/x",
      "https://api.example.com/x",
      "https://evil.example/x",
    ];

    const next = rng(0x7169);
    const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)];
    const ran = new Set<string>();
    for (let i = 0; i < 20_000; i++) {
      const placeholder = () => `{{${pick(names)}}}`;
      const headers: Record<string, string> = {};
      for (let h = Math.floor(next() * 3); h > 0; h--) {
        const parts = Array.from({ length: 1 + Math.floor(next() * 3) }, () =>
          next() < 0.7 ? placeholder() : pick(["Bearer ", "x", "}}", "{{", "{", "-"]),
        );
        headers[`${pick(["Authorization", "X-Api-Key", "X-Other"])}-${h}`] = parts.join("");
      }
      const request: UseRequest = {
        credential: pick(names),
        method: "GET",
        url: pick(URLS),
        headers,
      };
      const calls: { args: string[]; stdin: string }[] = [];
      const reply = await requestWithCredential(many, request, async (args, stdin) => {
        calls.push({ args, stdin });
        return { code: 0, stdout: `${args.join(" ")}\n${stdin}\n200`, stderr: stdin };
      });
      const where = `case ${i}: ${JSON.stringify(request)}`;

      // No secret of any credential comes back to the agent.
      // One `expect` over a filtered list: one per secret made this test time out on a busy machine.
      const text = JSON.stringify(reply);
      expect(
        secrets.filter((secret) => text.includes(secret)),
        where,
      ).toEqual([]);
      if (calls.length === 0) continue;
      const [{ args, stdin }] = calls;

      // Exactly one credential matched by name (duplicates are refused), and it went to its own origin.
      const own = named.filter(([name]) => name === request.credential);
      expect(own, where).toHaveLength(1);
      const [[name, host, secret]] = own;
      ran.add(name);
      expect(new URL(args[args.indexOf("--url") + 1]).host, where).toBe(host);
      // Only its own secret reached curl, only on stdin, and only where its own placeholder was.
      const argv = args.join("\n");
      expect(
        secrets.filter((s) => argv.includes(s) || (s !== secret && stdin.includes(s))),
        where,
      ).toEqual([]);
      const asked = Object.values(headers).join("").split(`{{${name}}}`).length - 1;
      expect(stdin.split(secret).length - 1, where).toBe(asked);
    }
    // Every uniquely named credential was used at least once, so each odd name was exercised.
    expect([...ran].sort()).toEqual(
      named
        .map(([name]) => name)
        .filter((name, _, all) => all.indexOf(name) === all.lastIndexOf(name))
        .sort(),
    );
  });
});

describe("method and path limits fuzz (TIM-177)", () => {
  const limited: VaultEntry[] = [
    { ...entries[0], agentMethods: ["GET"], agentPaths: ["/user", "/repos/me/*"] },
  ];
  // Pieces that combine into `..`, encoded slashes, extra and trailing segments, and lookalikes.
  const PIECES = [
    "/user",
    "/repos",
    "/me",
    "/x",
    "/",
    "/..",
    "/.",
    "/%2e%2e",
    "/%2E.",
    "/.%2e",
    "%2f",
    "%2F",
    "%5c",
    "%252f",
    "%25",
    "%00",
    "%0a",
    "\\",
    "//",
    ";",
    "/user;x",
    "%75ser",
    "/USER",
    "?a=/user",
    "#/user",
    "/admin",
    "/me%2f..%2fadmin",
  ];
  const ALLOWED = /^\/(user|repos\/me\/[^/]*)$/;

  it("only GETs to /user or one segment under /repos/me/ ever reach the prompt or curl", async () => {
    const next = rng(0x7177);
    const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)];
    let ran = 0;
    for (let i = 0; i < 20_000; i++) {
      let path = "";
      for (let n = 1 + Math.floor(next() * 5); n > 0; n--) path += pick(PIECES);
      const method = pick(["GET", "get", "HEAD", "POST", "DELETE"]);
      const request = { credential: "github", method, url: `${ORIGIN}${path}`, headers: {} };
      const where = `case ${i}: ${JSON.stringify(request)}`;
      const asked: string[] = [];
      const calls: string[][] = [];
      await requestWithCredential(
        limited,
        request,
        async (args) => {
          calls.push(args);
          return { code: 0, stdout: "\n200", stderr: "" };
        },
        {
          approve: async (use) => {
            asked.push(use.path);
            return { ok: true, via: "prompt" };
          },
        },
      );
      expect(calls.length, where).toBe(asked.length);
      if (calls.length === 0) continue;
      ran++;
      const [args] = calls;
      expect(args.slice(args.indexOf("-X"), args.indexOf("-X") + 2), where).toEqual(["-X", "GET"]);
      // An independent parse, decoded the way a lenient server would, still lands inside the limits.
      const sent = new URL(args[args.indexOf("--url") + 1]).pathname;
      expect(sent, where).not.toMatch(/%(2f|5c|25|00)/i);
      const decoded = decodeURIComponent(sent);
      expect(decoded, where).toMatch(ALLOWED);
      expect(decoded.split("/"), where).not.toContain("..");
    }
    expect(ran).toBeGreaterThan(100);
  });
});
