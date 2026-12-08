import { renameSync, statSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DENY_COOLDOWN_MS,
  FillBroker,
  getFillSocketPath,
  parseFillRequest,
  startFillServer,
} from "./fillSocket.js";
import type { VaultEntry } from "./types.js";

const entries: VaultEntry[] = [
  {
    type: "password",
    name: "GitHub",
    username: "me",
    password: "hunter2",
    url: "https://github.com",
    id: "gh",
    createdAt: "2026-01-01T00:00:00.000Z",
  },
  {
    type: "password",
    name: "GitHub work",
    username: "work",
    password: "s3cret",
    url: "github.com",
    id: "gh2",
    createdAt: "2026-01-01T00:00:00.000Z",
  },
];

describe("FillBroker", () => {
  it("answers locked with no session and no-match for other sites", async () => {
    expect(await new FillBroker(() => null).request("https://github.com")).toEqual({
      ok: false,
      reason: "locked",
    });
    expect(await new FillBroker(() => entries).request("https://gitlab.com")).toEqual({
      ok: false,
      reason: "no-match",
    });
  });

  it("releases only the entry the user picks", async () => {
    const broker = new FillBroker(() => entries);
    const reply = broker.request("https://github.com/login");
    const prompt = broker.getPending();
    expect(prompt?.origin).toBe("https://github.com");
    expect(prompt?.matches.map((entry) => entry.id)).toEqual(["gh", "gh2"]);
    expect(await broker.request("https://github.com")).toEqual({ ok: false, reason: "busy" });
    prompt?.answer("gh2");
    expect(await reply).toEqual({ ok: true, username: "work", password: "s3cret" });
    expect(broker.getPending()).toBeNull();
  });

  it("refuses requests for a while after a denial", async () => {
    let now = 1_000;
    const broker = new FillBroker(() => entries, { now: () => now });
    const reply = broker.request("https://github.com");
    broker.getPending()?.answer(null);
    expect(await reply).toEqual({ ok: false, reason: "denied" });
    expect(await broker.request("https://github.com")).toEqual({ ok: false, reason: "busy" });
    now += DENY_COOLDOWN_MS;
    void broker.request("https://github.com");
    expect(broker.getPending()).not.toBeNull();
  });

  it("times out, and cancel answers locked", async () => {
    vi.useFakeTimers();
    try {
      const broker = new FillBroker(() => entries, { timeoutMs: 50 });
      const late = broker.request("https://github.com");
      vi.advanceTimersByTime(50);
      expect(await late).toEqual({ ok: false, reason: "timeout" });

      const locked = broker.request("https://github.com");
      const prompt = broker.getPending();
      broker.cancel();
      prompt?.answer("gh");
      expect(await locked).toEqual({ ok: false, reason: "locked" });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("parseFillRequest", () => {
  it("accepts only the exact request shape", () => {
    expect(parseFillRequest('{"v":1,"type":"fill","origin":"https://a.com"}')).toBe(
      "https://a.com",
    );
    for (const bad of [
      "nope",
      "[]",
      '{"v":2,"type":"fill","origin":"x"}',
      '{"v":1,"type":"list","origin":"x"}',
      '{"v":1,"type":"fill","origin":1}',
      '{"v":1,"type":"fill","origin":"x","all":true}',
      JSON.stringify({ v: 1, type: "fill", origin: "x".repeat(2049) }),
    ]) {
      expect(parseFillRequest(bad)).toBeNull();
    }
  });
});

describe("startFillServer", () => {
  let home: string;
  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "wr-fill-"));
    vi.stubEnv("WARDRUNE_HOME", home);
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(home, { force: true, recursive: true });
  });

  function send(text: string, file = getFillSocketPath()): Promise<string> {
    return new Promise((resolve, reject) => {
      const socket = connect(file);
      let out = "";
      socket.on("data", (chunk) => {
        out += chunk.toString();
      });
      socket.on("close", () => resolve(out));
      socket.on("error", reject);
      socket.write(text);
    });
  }

  it("relays one request to the broker and replies", async () => {
    const broker = new FillBroker(() => entries);
    const close = await startFillServer(broker);
    try {
      expect(statSync(getFillSocketPath()).mode & 0o777).toBe(0o600);
      const reply = send('{"v":1,"type":"fill","origin":"https://github.com"}\n');
      await vi.waitFor(() => expect(broker.getPending()).not.toBeNull());
      broker.getPending()?.answer("gh");
      expect(JSON.parse(await reply)).toEqual({ ok: true, username: "me", password: "hunter2" });
      expect(await send('{"v":1,"type":"dump"}\n')).toBe("");
    } finally {
      await close();
    }
  });

  it("refuses requests once its socket file is renamed or replaced (TIM-165)", async () => {
    const agent = vi.fn(async () => ({ ok: true }));
    const close = await startFillServer(new FillBroker(() => entries), agent);
    try {
      // Another process moves our socket aside and would listen in its place.
      const moved = join(home, "moved.sock");
      renameSync(getFillSocketPath(), moved);
      expect(await send('{"v":1,"type":"agent-list"}\n', moved)).toBe("");
      expect(agent).not.toHaveBeenCalled();
    } finally {
      await close();
    }
  });

  it("replaces a leftover socket file and cancels a prompt on close", async () => {
    writeFileSync(getFillSocketPath(), "");
    const broker = new FillBroker(() => entries);
    const close = await startFillServer(broker);
    const reply = send('{"v":1,"type":"fill","origin":"https://github.com"}\n');
    await vi.waitFor(() => expect(broker.getPending()).not.toBeNull());
    await close();
    expect(await reply).toBe("");
    expect(broker.getPending()).toBeNull();
  });
});
