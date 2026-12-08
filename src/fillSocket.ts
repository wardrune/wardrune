import { chmodSync, mkdirSync, statSync, unlinkSync } from "node:fs";
import { connect, createServer, type Socket } from "node:net";
import path from "node:path";
import {
  type AgentRequest,
  CURL_MAX_TIME_S,
  MAX_AGENT_REQUEST_BYTES,
  parseAgentRequest,
} from "./agentBroker.js";
import { AGENT_PROMPT_TIMEOUT_MS } from "./agentGate.js";
import { matchEntries, originKey, type PasswordEntry } from "./fillMatch.js";
import type { VaultEntry } from "./types.js";
import { getVaultDir } from "./vault.js";

export type FillFailure = "not-running" | "locked" | "no-match" | "denied" | "busy" | "timeout";

export type FillReply =
  | { ok: true; username: string; password: string }
  | { ok: false; reason: FillFailure };

/** A browser request waiting for the user's answer in the terminal. */
export type FillPrompt = {
  /** Origin as `originKey` gives it (punycode host), shown to the user. */
  origin: string;
  matches: PasswordEntry[];
  /** Entry id to fill, or null to deny. */
  answer: (id: string | null) => void;
};

export const FILL_TIMEOUT_MS = 30_000;
export const DENY_COOLDOWN_MS = 10_000;
export const MAX_REQUEST_BYTES = 4096;

/**
 * One fill request at a time, answered only by the user in the TUI. Requests
 * never touch the idle timer; `cancel()` (on lock) answers `locked`.
 */
export class FillBroker {
  #pending: FillPrompt | null = null;
  #cancel: () => void = () => {};
  #deniedUntil = 0;
  readonly #listeners = new Set<() => void>();
  readonly #entries: () => readonly VaultEntry[] | null;
  readonly #timeoutMs: number;
  readonly #now: () => number;

  constructor(
    entries: () => readonly VaultEntry[] | null,
    { timeoutMs = FILL_TIMEOUT_MS, now = Date.now } = {},
  ) {
    this.#entries = entries;
    this.#timeoutMs = timeoutMs;
    this.#now = now;
  }

  getPending = (): FillPrompt | null => this.#pending;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  request(pageUrl: string): Promise<FillReply> {
    const entries = this.#entries();
    if (!entries) return Promise.resolve({ ok: false, reason: "locked" });
    if (this.#pending || this.#now() < this.#deniedUntil) {
      return Promise.resolve({ ok: false, reason: "busy" });
    }
    const matches = matchEntries(entries, pageUrl);
    const origin = originKey(pageUrl);
    if (!origin || matches.length === 0) return Promise.resolve({ ok: false, reason: "no-match" });

    return new Promise((resolve) => {
      const finish = (reply: FillReply) => {
        if (this.#pending !== prompt) return;
        clearTimeout(timer);
        this.#pending = null;
        if (!reply.ok && reply.reason === "denied")
          this.#deniedUntil = this.#now() + DENY_COOLDOWN_MS;
        resolve(reply);
        this.#notify();
      };
      const prompt: FillPrompt = {
        origin,
        matches,
        answer: (id) => {
          const entry = id === null ? undefined : matches.find((item) => item.id === id);
          finish(
            entry
              ? { ok: true, username: entry.username, password: entry.password }
              : { ok: false, reason: "denied" },
          );
        },
      };
      const timer = setTimeout(() => finish({ ok: false, reason: "timeout" }), this.#timeoutMs);
      this.#pending = prompt;
      this.#cancel = () => finish({ ok: false, reason: "locked" });
      this.#notify();
    });
  }

  /** Drop any open prompt; its request gets `locked`. */
  cancel(): void {
    this.#cancel();
  }

  #notify(): void {
    for (const listener of this.#listeners) listener();
  }
}

/** Send one JSON request to the TUI and parse its reply; null if no TUI answered. */
export function askTui(body: unknown, socketPath = getFillSocketPath()): Promise<unknown> {
  return new Promise((resolve) => {
    const socket = connect(socketPath);
    let out = "";
    socket.on("data", (chunk) => {
      out += chunk.toString("utf8");
    });
    socket.on("error", () => resolve(null));
    socket.on("close", () => {
      try {
        resolve(JSON.parse(out));
      } catch {
        resolve(null);
      }
    });
    // Not end(): a half-closed client makes the server close before it can reply.
    socket.write(`${JSON.stringify(body)}\n`);
  });
}

export function getFillSocketPath(): string {
  return path.join(getVaultDir(), "wardrune.sock");
}

/** The request body if it is exactly `{v:1, type:"fill", origin}`, else null. */
export function parseFillRequest(text: string): string | null {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const { v, type, origin } = body as Record<string, unknown>;
  const ok =
    Object.keys(body).length === 3 &&
    v === 1 &&
    type === "fill" &&
    typeof origin === "string" &&
    origin.length <= 2048;
  return ok ? origin : null;
}

/**
 * Listen on `$WARDRUNE_HOME/wardrune.sock` (0600 in the 0700 vault dir). Only
 * the instance-lock holder calls this, so a leftover socket file is ours to
 * remove. One newline-terminated JSON request per connection, one reply.
 * Bodies are never logged. Resolves to a close function.
 */
export async function startFillServer(
  broker: FillBroker,
  /** Agent Broker requests (TIM-157); omit to refuse them. */
  agent?: (request: AgentRequest) => Promise<unknown>,
): Promise<() => Promise<void>> {
  const file = getFillSocketPath();
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  try {
    unlinkSync(file);
  } catch {
    // No leftover socket.
  }
  const sockets = new Set<Socket>();
  /** Inode of our socket file, set once listening. */
  let ino = -1;
  /**
   * False if `wardrune.sock` is no longer our socket. A same-user process could
   * rename ours and listen in its place to collect lease tokens from relays,
   * then reach us through the renamed file (TIM-165); refuse that.
   */
  const stillOurs = () => {
    try {
      return statSync(file).ino === ino;
    } catch {
      return false;
    }
  };
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    // An agent request waits for approval, then for curl, with nothing sent meanwhile.
    const idleMs = agent ? AGENT_PROMPT_TIMEOUT_MS + CURL_MAX_TIME_S * 1_000 : FILL_TIMEOUT_MS;
    socket.setTimeout(idleMs + 5_000, () => socket.destroy());
    socket.on("error", () => socket.destroy());
    let buffered = "";
    let handled = false;
    // Agent requests carry bodies; fill requests are still parsed only up to MAX_REQUEST_BYTES.
    const cap = agent ? MAX_AGENT_REQUEST_BYTES : MAX_REQUEST_BYTES;
    socket.on("data", (chunk: Buffer) => {
      if (handled) return;
      buffered += chunk.toString("utf8");
      const end = buffered.indexOf("\n");
      if (end < 0) {
        if (buffered.length > cap) socket.destroy();
        return;
      }
      handled = true;
      if (!stillOurs()) {
        socket.destroy();
        return;
      }
      const line = end <= cap ? buffered.slice(0, end) : "";
      const origin = end <= MAX_REQUEST_BYTES ? parseFillRequest(line) : null;
      const agentRequest = agent && origin === null ? parseAgentRequest(line) : null;
      if (origin === null && !agentRequest) {
        socket.destroy();
        return;
      }
      const reply = agent && agentRequest ? agent(agentRequest) : broker.request(origin as string);
      // ponytail: a client that hangs up mid-prompt still gets answered into a closed socket.
      void reply.then((body) => {
        if (!socket.destroyed) socket.end(`${JSON.stringify(body)}\n`);
      });
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(file, () => {
      server.off("error", reject);
      resolve();
    });
  });
  chmodSync(file, 0o600);
  ino = statSync(file).ino;
  return () =>
    new Promise<void>((resolve) => {
      broker.cancel();
      for (const socket of sockets) socket.destroy();
      server.close(() => resolve());
    });
}
