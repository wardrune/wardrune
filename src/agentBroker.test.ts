import { describe, expect, it } from "vitest";
import type { AgentUse } from "./agentGate.js";
import {
  type Credential,
  type CurlRunner,
  listCredentials,
  parseAgentMethods,
  parseAgentPaths,
  parseAgentRequest,
  parseAgentReturns,
  pathAllowed,
  redact,
  relayFingerprint,
  requestWithCredential,
} from "./agentBroker.js";
import type { VaultEntry } from "./types.js";

const TOKEN = "ghp_SECRETvalue1234567890";

const base = { createdAt: "2026-01-01T00:00:00.000Z" };
const entries: VaultEntry[] = [
  {
    ...base,
    id: "1",
    type: "apiKey",
    name: "github",
    key: TOKEN,
    url: "api.github.com",
    tags: ["agent"],
  },
  { ...base, id: "2", type: "apiKey", name: "untagged", key: "nope-1", url: "api.github.com" },
  {
    ...base,
    id: "3",
    type: "password",
    name: "plainhttp",
    username: "u",
    password: "nope-2",
    url: "http://example.com",
    tags: ["agent"],
  },
  { ...base, id: "4", type: "note", name: "note", body: "nope-3", tags: ["agent"] },
];

/** Fake curl that echoes the headers it was given, the way an echo server would. */
function echoCurl(calls: { args: string[]; stdin: string }[] = []): CurlRunner {
  return async (args, stdin) => {
    calls.push({ args, stdin });
    return { code: 0, stdout: `you sent:\n${stdin}\n200`, stderr: "" };
  };
}

const get = (url: string, headers: Record<string, string> = {}) => ({
  credential: "github",
  method: "GET",
  url,
  headers,
});

describe("listCredentials", () => {
  it("lists only agent-tagged https entries, names and hosts only", () => {
    const list = listCredentials(entries);
    expect(list).toEqual([{ name: "github", host: "https://api.github.com" }]);
    expect(JSON.stringify(list)).not.toContain(TOKEN);
  });
});

describe("requestWithCredential", () => {
  it("fills the placeholder on curl's stdin, never argv, and redacts the reply", async () => {
    const calls: { args: string[]; stdin: string }[] = [];
    const reply = await requestWithCredential(
      entries,
      get("https://api.github.com/user", { Authorization: "Bearer {{github}}" }),
      echoCurl(calls),
    );
    expect(calls[0].stdin).toBe(`Authorization: Bearer ${TOKEN}\n`);
    expect(calls[0].args.join(" ")).not.toContain(TOKEN);
    expect(calls[0].args).toEqual(expect.arrayContaining(["-q", "--proto", "=https", "@-"]));
    expect(reply).toEqual({
      ok: true,
      status: 200,
      output: "you sent:\nAuthorization: Bearer [redacted:github]\n",
    });
  });

  it("refuses a host off the allowlist without running curl", async () => {
    const calls: { args: string[]; stdin: string }[] = [];
    for (const url of [
      "https://evil.example/x",
      "https://api.github.com.evil.example/",
      "https://gist.github.com/",
      "http://api.github.com/user",
      "https://api.github.com:8443/",
    ]) {
      const reply = await requestWithCredential(
        entries,
        get(url, { Authorization: "{{github}}" }),
        echoCurl(calls),
      );
      expect(reply).toEqual({
        ok: false,
        error: "github may only be sent to https://api.github.com",
      });
    }
    expect(calls).toHaveLength(0);
  });

  it("refuses untagged, non-https and unknown credentials", async () => {
    for (const credential of ["untagged", "plainhttp", "note", "missing"]) {
      const reply = await requestWithCredential(
        entries,
        { ...get("https://api.github.com/"), credential },
        echoCurl(),
      );
      expect(reply).toEqual({ ok: false, error: "No such agent credential" });
    }
  });

  it("refuses placeholders outside header values and header injection", async () => {
    const run = echoCurl();
    const cases = [
      get("https://api.github.com/?t={{github}}"),
      { ...get("https://api.github.com/"), body: "{{github}}" },
      get("https://api.github.com/", { X: "{{other}}" }),
      get("https://api.github.com/", { X: "a\r\nHost: evil.example" }),
      get("https://api.github.com/", { X: "a\u0000{{github}}" }),
      get("https://api.github.com/", { "Bad Name": "x" }),
      { ...get("https://api.github.com/"), method: "CONNECT" },
    ];
    for (const request of cases) {
      expect((await requestWithCredential(entries, request, run)).ok).toBe(false);
    }
  });

  it("refuses routing headers and URLs with credentials", async () => {
    const run = echoCurl();
    for (const request of [
      get("https://api.github.com/", { Host: "evil.example" }),
      get("https://api.github.com/", { "X-Forwarded-Host": "evil.example" }),
      get("https://user@api.github.com/"),
      get("not a url"),
    ]) {
      expect((await requestWithCredential(entries, request, run)).ok).toBe(false);
    }
  });

  it("gives curl the URL string that passed the check", async () => {
    const calls: { args: string[]; stdin: string }[] = [];
    await requestWithCredential(
      entries,
      get("https://api.github.com\\@evil.example/\tx"),
      echoCurl(calls),
    );
    const url = calls[0].args[calls[0].args.indexOf("--url") + 1];
    expect(url).toBe("https://api.github.com/@evil.example/x");
  });

  it("sends HEAD with --head, not -X", async () => {
    const calls: { args: string[]; stdin: string }[] = [];
    await requestWithCredential(
      entries,
      { ...get("https://api.github.com/"), method: "head" },
      echoCurl(calls),
    );
    expect(calls[0].args).toContain("--head");
    expect(calls[0].args).not.toContain("-X");
  });

  it("hides credentials with short secrets", () => {
    const short = { ...entries[0], id: "9", name: "short", key: "abc1" } as VaultEntry;
    expect(listCredentials([short])).toEqual([]);
  });

  it("reports a lock that aborts the request", async () => {
    const abort = new AbortController();
    const reply = await requestWithCredential(
      entries,
      get("https://api.github.com/"),
      async () => {
        abort.abort();
        return { code: null, stdout: "", stderr: "aborted" };
      },
      { signal: abort.signal },
    );
    expect(reply).toEqual({ ok: false, error: "Wardrune locked during the request" });
  });

  it("tells the approver when the key has expired (TIM-182)", async () => {
    const seen: AgentUse[] = [];
    const approve = async (use: AgentUse) => {
      seen.push(use);
      return { ok: true as const, via: "prompt" as const };
    };
    const dated = (expiresAt: string) =>
      entries.map((entry) => (entry.id === "1" ? { ...entry, expiresAt } : entry));
    await requestWithCredential(dated("2000-01-01"), get("https://api.github.com/"), echoCurl(), {
      approve,
    });
    await requestWithCredential(dated("9999-01-01"), get("https://api.github.com/"), echoCurl(), {
      approve,
    });
    expect(seen.map((use) => use.expiredOn)).toEqual(["2000-01-01", undefined]);
  });

  it("shows the approver the relay's fingerprint, never its id (TIM-167)", async () => {
    const relay = "r".repeat(22);
    const seen: AgentUse[] = [];
    const approve = async (use: AgentUse) => {
      seen.push(use);
      return { ok: true as const, via: "prompt" as const };
    };
    await requestWithCredential(entries, { ...get("https://api.github.com/"), relay }, echoCurl(), {
      approve,
    });
    await requestWithCredential(entries, get("https://api.github.com/"), echoCurl(), { approve });
    expect(seen[0].relay).toBe(relayFingerprint(relay));
    expect(JSON.stringify(seen[0])).not.toContain(relay);
    expect(seen[1]).not.toHaveProperty("relay");
  });

  it("hands back the lease token from the approval, also when curl fails", async () => {
    const token = "t".repeat(43);
    const approve = async () => ({ ok: true as const, via: "prompt" as const, client: token });
    const request = get("https://api.github.com/", { A: "{{github}}" });
    expect(await requestWithCredential(entries, request, echoCurl(), { approve })).toMatchObject({
      ok: true,
      client: token,
    });
    const failing = async () => ({ code: 6, stdout: "", stderr: "no route" });
    expect(await requestWithCredential(entries, request, failing, { approve })).toEqual({
      ok: false,
      error: "no route",
      client: token,
    });
    // No lease, no token.
    const once = async () => ({ ok: true as const, via: "prompt" as const });
    expect(
      await requestWithCredential(entries, request, echoCurl(), { approve: once }),
    ).not.toHaveProperty("client");
  });

  it("redacts the secret from curl errors", async () => {
    const reply = await requestWithCredential(
      entries,
      get("https://api.github.com/", { A: "{{github}}" }),
      async () => ({ code: 6, stdout: "", stderr: `curl: failed ${TOKEN}` }),
    );
    expect(reply).toEqual({ ok: false, error: "curl: failed [redacted:github]" });
  });

  it("redacts a base64 echo of the secret in the body (TIM-178)", async () => {
    const basic = Buffer.from(`me:${TOKEN}`).toString("base64");
    const reply = await requestWithCredential(
      entries,
      get("https://api.github.com/", { A: "{{github}}" }),
      async () => ({ code: 0, stdout: `{"auth":"Basic ${basic}"}\n200`, stderr: "" }),
    );
    expect(reply.ok && reply.output).toMatch(
      /^\{"auth":"Basic .{0,6}\[redacted:github\].{0,3}"\}$/,
    );
  });
});

describe("parseAgentRequest", () => {
  it("fingerprints a relay id as three groups of four hex digits, the same every time", () => {
    const relay = "r".repeat(22);
    expect(relayFingerprint(relay)).toMatch(/^[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}$/);
    expect(relayFingerprint(relay)).toBe(relayFingerprint(relay));
    expect(relayFingerprint("s".repeat(22))).not.toBe(relayFingerprint(relay));
  });

  it("accepts list and use shapes only", () => {
    expect(parseAgentRequest('{"v":1,"type":"agent-list"}')).toEqual({
      v: 1,
      type: "agent-list",
    });
    expect(
      parseAgentRequest(
        JSON.stringify({ v: 1, type: "agent-use", ...get("https://api.github.com/") }),
      ),
    ).toMatchObject({ credential: "github" });
    const token = "t".repeat(43);
    expect(
      parseAgentRequest(
        JSON.stringify({
          v: 1,
          type: "agent-use",
          ...get("https://api.github.com/"),
          client: token,
        }),
      ),
    ).toMatchObject({ client: token });
    for (const bad of [
      "nope",
      "[]",
      '{"v":2,"type":"agent-list"}',
      '{"v":1,"type":"agent-list","x":1}',
      '{"v":1,"type":"agent-use","credential":"g","method":"GET","url":"u","headers":{"a":1}}',
      // A relay id that isn't the shape `wardrune mcp` sends (TIM-167).
      JSON.stringify({ v: 1, type: "agent-use", ...get("https://api.github.com/"), relay: "x" }),
      // A lease token that isn't a string, or isn't the shape the TUI issues (TIM-165).
      JSON.stringify({
        v: 1,
        type: "agent-use",
        ...get("https://api.github.com/"),
        client: 5,
      }),
      JSON.stringify({
        v: 1,
        type: "agent-use",
        ...get("https://api.github.com/"),
        client: "short",
      }),
    ]) {
      expect(parseAgentRequest(bad)).toBeNull();
    }
  });
});

describe("redact", () => {
  it("replaces every occurrence", () => {
    expect(redact("a S b S", "n", "S")).toBe("a [redacted:n] b [redacted:n]");
  });

  // TIM-178: encoded copies of the secret.
  const secret = "?s3cr+t/val ue?&~é"; // base64 holds both + and /
  const bytes = Buffer.from(secret);
  const b64 = bytes.toString("base64");
  const urlSafe = (s: string) => s.replace(/\+/g, "-").replace(/\//g, "_");
  const pct = encodeURIComponent(secret);
  const form = new URLSearchParams({ s: secret }).toString().slice(2);
  const hex = bytes.toString("hex");

  it.each([
    ["base64", b64],
    ["base64 unpadded", b64.replace(/=+$/, "")],
    ["base64url", urlSafe(b64)],
    ["base64url unpadded", urlSafe(b64).replace(/=+$/, "")],
    ["percent-encoded", pct],
    ["percent-encoded lowercase", pct.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase())],
    ["form-encoded", form],
    ["hex", hex],
    ["hex uppercase", hex.toUpperCase()],
    ["JSON-escaped base64", b64.replaceAll("/", "\\/")],
  ])("redacts the %s form", (_, encoded) => {
    expect(encoded).not.toBe(secret);
    expect(redact(`a ${encoded} b`, "n", secret)).toBe("a [redacted:n] b");
  });

  it.each(["u:", "us:", "use:"])(
    "redacts the secret inside a Basic auth string after %j",
    (user) => {
      for (const enc of [
        (b: Buffer) => b.toString("base64"),
        (b: Buffer) => b.toString("base64url"),
      ]) {
        const basic = enc(Buffer.from(`${user}${secret}`));
        const out = redact(`Authorization: Basic ${basic}`, "n", secret);
        expect(out).toContain("[redacted:n]");
        // Left over: the user's chars plus the few that mix user or padding with the secret.
        expect(
          out.replace(/^Authorization: Basic /, "").replace("[redacted:n]", "").length,
        ).toBeLessThanOrEqual(Math.ceil((user.length * 4) / 3) + 1 + 2);
      }
    },
  );

  it("leaves unrelated text alone", () => {
    expect(redact("hello 1234567890abcdef world", "n", "longsecretvalue1")).toBe(
      "hello 1234567890abcdef world",
    );
  });
});

describe("method and path limits (TIM-177)", () => {
  const limited: VaultEntry[] = [
    {
      ...base,
      id: "9",
      type: "apiKey",
      name: "github",
      key: TOKEN,
      url: "api.github.com",
      tags: ["agent"],
      agentMethods: ["GET"],
      agentPaths: ["/user", "/repos/me/*", "/gists/**"],
    },
  ];
  const ask = (method: string, url: string) =>
    requestWithCredential(limited, { credential: "github", method, url, headers: {} }, echoCurl(), {
      approve: async (use) => {
        prompts.push(use);
        return { ok: true, via: "prompt" };
      },
      blocked: (use) => blocked.push(use),
    });
  let prompts: AgentUse[] = [];
  let blocked: AgentUse[] = [];

  it("lists the limits with the credential", () => {
    expect(listCredentials(limited)).toEqual([
      {
        name: "github",
        host: "https://api.github.com",
        methods: ["GET"],
        paths: ["/user", "/repos/me/*", "/gists/**"],
      },
    ]);
  });

  it("refuses outside the limits without a prompt, and shows the limits in the prompt", async () => {
    prompts = [];
    blocked = [];
    expect(await ask("DELETE", "https://api.github.com/user")).toEqual({
      ok: false,
      error: "github may only use GET",
    });
    expect(await ask("GET", "https://api.github.com/user/keys")).toMatchObject({ ok: false });
    expect(prompts).toEqual([]);
    expect(blocked.map((use) => `${use.method} ${use.path}`)).toEqual([
      "DELETE /user",
      "GET /user/keys",
    ]);
    expect(await ask("get", "https://api.github.com/repos/me/x?page=2")).toMatchObject({
      ok: true,
    });
    expect(prompts[0]).toMatchObject({
      methods: ["GET"],
      paths: ["/user", "/repos/me/*", "/gists/**"],
    });
  });

  it("matches * within a segment, ** across, and refuses path tricks", () => {
    const patterns = ["/user", "/repos/me/*", "/gists/**"];
    const ok = (url: string) => pathAllowed(new URL(url, "https://a.example").pathname, patterns);
    for (const good of ["/user", "/repos/me/x", "/repos/me/", "/gists/a/b/c", "/repos/me/a%20b"]) {
      expect(ok(good), good).toBe(true);
    }
    for (const bad of [
      "/user/",
      "/user/keys",
      "/users",
      "/USER",
      "/repos/me/x/y",
      "/repos/me/x%2fy",
      "/repos/me/x%2Fy",
      "/repos/me/x%5cy",
      "/repos/me/x%252fy",
      "/repos/me/x%00",
      "/repos/me/../other/x",
      "/repos/me/%2e%2e/other",
      "/repos/me/x/..%2f..%2fadmin",
      "/user/../admin",
      "/user;/../admin",
      "/repos/mex",
      "/repos/me%2fx",
      "/repos/me/%E0%A4%A",
      "/gists",
    ]) {
      expect(ok(bad), bad).toBe(false);
    }
  });

  it("parses the form's lists and rejects bad items", () => {
    expect(parseAgentMethods(" get, post GET ")).toEqual(["GET", "POST"]);
    expect(parseAgentMethods("")).toEqual([]);
    expect(parseAgentMethods("GET CONNECT")).toMatch(/CONNECT/);
    expect(parseAgentPaths("/user, /repos/me/*")).toEqual(["/user", "/repos/me/*"]);
    expect(parseAgentPaths("user")).toMatch(/must start with \//);
    expect(parseAgentPaths("/a?b")).toMatch(/must start/);
    expect(parseAgentPaths("/a%2f")).toMatch(/must start/);
  });

  it("an empty list allows nothing", async () => {
    const none: VaultEntry[] = [{ ...limited[0], agentMethods: [] } as VaultEntry];
    const reply = await requestWithCredential(
      none,
      { credential: "github", method: "GET", url: "https://api.github.com/user", headers: {} },
      echoCurl(),
    );
    expect(reply).toEqual({ ok: false, error: "github may only use no methods" });
  });
});

describe("tokens returned in replies (TIM-181)", () => {
  const ACCESS = "gho_ACCESStoken0987654321";
  const oauth: VaultEntry[] = [
    {
      ...entries[0],
      agentMethods: ["POST", "GET"],
      agentPaths: ["/login/**", "/user"],
      agentReturns: ["access_token", "data.session.token", "missing.field"],
    },
  ];
  const replyWith =
    (body: string): CurlRunner =>
    async () => ({
      code: 0,
      stdout: `${body}\n200`,
      stderr: "",
    });
  const post = {
    credential: "github",
    method: "POST",
    url: "https://api.github.com/login/oauth",
    headers: {},
  };

  it("redacts declared fields, nested ones too, and keeps them with the parent's limits", async () => {
    const kept: Credential[] = [];
    const body = JSON.stringify({
      access_token: ACCESS,
      data: { session: { token: "sess_NESTEDtoken12345" } },
      scope: "repo",
    });
    const reply = await requestWithCredential(oauth, post, replyWith(body), {
      keep: (credential) => kept.push(credential),
    });
    expect(JSON.stringify(reply)).not.toContain(ACCESS);
    expect(JSON.stringify(reply)).not.toContain("sess_NESTEDtoken12345");
    expect(reply).toEqual({
      ok: true,
      status: 200,
      output: JSON.stringify({
        access_token: "[redacted:github.access_token]",
        data: { session: { token: "[redacted:github.data.session.token]" } },
        scope: "repo",
      }),
      derived: ["github.access_token", "github.data.session.token"],
    });
    // The missing field is skipped; the kept ones inherit origin, methods and paths, not `returns`.
    expect(kept).toEqual([
      {
        id: "1#access_token",
        name: "github.access_token",
        origin: "https://api.github.com",
        secret: ACCESS,
        methods: ["POST", "GET"],
        paths: ["/login/**", "/user"],
      },
      expect.objectContaining({ name: "github.data.session.token", id: "1#data.session.token" }),
    ]);
  });

  it("a derived token is used by name, limited like its parent, and redacted from every reply", async () => {
    const derived = [
      {
        id: "1#access_token",
        name: "github.access_token",
        origin: "https://api.github.com",
        secret: ACCESS,
        expires: Date.now() + 60_000,
      },
    ];
    const calls: { args: string[]; stdin: string }[] = [];
    const uses: AgentUse[] = [];
    const reply = await requestWithCredential(
      oauth,
      {
        credential: "github.access_token",
        method: "GET",
        url: "https://api.github.com/user",
        headers: { Authorization: "Bearer {{github.access_token}}" },
      },
      echoCurl(calls),
      {
        derived: () => derived,
        approve: async (use) => {
          uses.push(use);
          return { ok: true, via: "prompt" };
        },
      },
    );
    expect(calls[0].stdin).toBe(`Authorization: Bearer ${ACCESS}\n`);
    expect(reply).toMatchObject({
      ok: true,
      output: expect.stringContaining("[redacted:github.access_token]"),
    });
    expect(JSON.stringify(reply)).not.toContain(ACCESS);
    expect(uses[0]).toMatchObject({ entryId: "1#access_token", name: "github.access_token" });
    // Another origin and another path are refused, as for the parent.
    expect(
      await requestWithCredential(
        oauth,
        { ...get("https://evil.example/user"), credential: "github.access_token" },
        echoCurl(),
        { derived: () => derived },
      ),
    ).toMatchObject({ ok: false, error: expect.stringContaining("may only be sent to") });
    expect(
      await requestWithCredential(
        oauth,
        { ...get("https://api.github.com/repos"), credential: "github.access_token" },
        echoCurl(),
        { derived: () => derived },
      ),
    ).toMatchObject({ ok: false, error: "github.access_token may only reach /login/**, /user" });
    // The parent's reply echoing the derived token is redacted too.
    const echoed = await requestWithCredential(
      oauth,
      get("https://api.github.com/user"),
      replyWith(`hi ${ACCESS}`),
      { derived: () => derived },
    );
    expect(echoed).toMatchObject({ output: "hi [redacted:github.access_token]" });
    // Untagging the parent, or dropping the field from it, ends the derived token at once.
    for (const parent of [
      { ...oauth[0], tags: [] },
      { ...oauth[0], agentReturns: ["other"] },
    ]) {
      expect(
        await requestWithCredential(
          [parent],
          { ...get("https://api.github.com/user"), credential: "github.access_token" },
          echoCurl(),
          { derived: () => derived },
        ),
      ).toEqual({ ok: false, error: "No such agent credential" });
      expect(listCredentials([parent], derived).map((c) => c.name)).not.toContain(
        "github.access_token",
      );
    }
  });

  it("refuses a derived token that expired or was replaced while approval waited", async () => {
    let live = [
      {
        id: "1#access_token",
        name: "github.access_token",
        origin: "x",
        secret: ACCESS,
        expires: 1,
      },
    ];
    const calls: { args: string[]; stdin: string }[] = [];
    const reply = await requestWithCredential(
      oauth,
      { ...get("https://api.github.com/user"), credential: "github.access_token" },
      echoCurl(calls),
      {
        derived: () => live,
        approve: async () => {
          live = [];
          return { ok: true, via: "prompt" };
        },
      },
    );
    expect(reply).toEqual({ ok: false, error: "github.access_token expired; get a new one" });
    expect(calls).toHaveLength(0);
  });

  it("redacts a token kept by another request while this one waited", async () => {
    let live: { id: string; name: string; origin: string; secret: string; expires: number }[] = [];
    const reply = await requestWithCredential(
      oauth,
      get("https://api.github.com/user"),
      replyWith(`new ${ACCESS}`),
      {
        derived: () => live,
        approve: async () => {
          live = [{ id: "1#access_token", name: "?", origin: "?", secret: ACCESS, expires: 1 }];
          return { ok: true, via: "prompt" };
        },
      },
    );
    expect(reply).toMatchObject({ output: "new [redacted:github.access_token]" });
  });

  it("reads a form-encoded reply and withholds a body it can't redact", async () => {
    const form = await requestWithCredential(
      oauth,
      post,
      replyWith(`access_token=${ACCESS}&scope=repo`),
    );
    expect(form).toMatchObject({
      output: "access_token=[redacted:github.access_token]&scope=repo",
      derived: ["github.access_token"],
    });
    // A repeated form field: every copy is redacted, and the body withheld.
    const twice = await requestWithCredential(
      oauth,
      post,
      replyWith(`access_token=${ACCESS}&access_token=other_LEAKY_token`),
    );
    expect(JSON.stringify(twice)).not.toContain("LEAKY");
    expect(JSON.stringify(twice)).not.toContain(ACCESS);
    // An object where a token was declared: no body at all.
    const odd = await requestWithCredential(
      oauth,
      post,
      replyWith(JSON.stringify({ access_token: { v: ACCESS } })),
    );
    expect(odd).toEqual({
      ok: true,
      status: 200,
      output: "[withheld: github.access_token could not be redacted]",
    });
    // A JSON escape the plain match misses: withheld, never leaked.
    const escaped = await requestWithCredential(
      oauth,
      post,
      replyWith('{"access_token":"gho_\\u0041CCESStoken0987654321"}'),
    );
    expect(JSON.stringify(escaped)).not.toContain("ACCESStoken");
  });

  it("parses the form field", () => {
    expect(parseAgentReturns("access_token, data.token")).toEqual(["access_token", "data.token"]);
    expect(parseAgentReturns("a..b")).toMatch(/dotted path/);
  });
});
