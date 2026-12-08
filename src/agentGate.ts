import { randomBytes } from "node:crypto";

/** What an agent asks to do; shown in the TUI prompt. The audit log keeps only name, origin, method and path. */
export type AgentUse = {
  entryId: string;
  name: string;
  origin: string;
  method: string;
  path: string;
  /** `?...` or empty; shown, never logged. */
  query: string;
  /** The entry's limits (TIM-177), shown so the user knows what a lease can reach. */
  methods?: string[];
  paths?: string[];
  /** The key's expiry date (TIM-182), set only once it has passed. Shown as a note; the request still runs if allowed. */
  expiredOn?: string;
  /** Fingerprint of the asking relay's id (TIM-167), if it sent one. A hint, not proof: shown, never logged. */
  relay?: string;
  /**
   * An SSH signature (TIM-179): `name` is the key, `path` what it signs. SSH clients send no
   * lease token, so an SSH lease covers that key for any program that can reach the agent socket.
   */
  ssh?: true;
};

/** A `use_credential` call waiting for the user's answer in the terminal. */
export type AgentPrompt = AgentUse & {
  /** New for every prompt, so the UI remounts (re-arming its 1 s guard) even for the same credential. */
  id: number;
  /**
   * True when the request carries a lease token this TUI issued (TIM-167):
   * the same relay you granted a lease to earlier. Unlike `relay`, it can't be faked.
   */
  leaseHolder: boolean;
  /** Lease length in ms (0 = this request only), or null to deny. */
  answer: (leaseMs: number | null) => void;
};

export type Approval =
  /** `client` is the lease token the TUI issued (TIM-165); the relay sends it back on later requests. */
  | { ok: true; via: "prompt" | "lease"; client?: string }
  /** `refused` is set when the user said no or let the prompt time out; those get logged. */
  | { ok: false; error: string; refused?: "denied" | "timeout" };

export const LEASE_CHOICES = [
  { label: "This request only", ms: 0 },
  { label: "15 minutes", ms: 15 * 60_000 },
  { label: "1 hour", ms: 60 * 60_000 },
] as const;

export const AGENT_PROMPT_TIMEOUT_MS = 30_000;
export const AGENT_DENY_COOLDOWN_MS = 10_000;

/**
 * Approval for agent credential use (TIM-161), modeled on `FillBroker`: one
 * prompt at a time, answered only in the TUI. An approval can grant a lease
 * for that client, entry, origin and method. A deny or timeout pauses that client's
 * prompts briefly (clients without a lease share one pause), so a retrying agent can't
 * keep the prompt up. Leases live in memory; `cancel()` (on lock) drops them and
 * answers any open prompt.
 */
export class AgentGate {
  #pending: AgentPrompt | null = null;
  #cancel: () => void = () => {};
  /**
   * Cooldown end per lease token (TIM-168), "" for clients without one. A client
   * without an issued token can't be told apart (it can send any relay id), so
   * those share one cooldown and a retry loop still can't keep the prompt up.
   */
  readonly #deniedUntil = new Map<string, number>();
  readonly #leases = new Map<string, number>();
  /** Lease tokens this TUI issued; a client can't pick its own. */
  readonly #issued = new Set<string>();
  #promptCount = 0;
  readonly #listeners = new Set<() => void>();
  readonly #timeoutMs: number;
  readonly #now: () => number;

  constructor({ timeoutMs = AGENT_PROMPT_TIMEOUT_MS, now = Date.now } = {}) {
    this.#timeoutMs = timeoutMs;
    this.#now = now;
  }

  getPending = (): AgentPrompt | null => this.#pending;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  /**
   * `client` is the lease token a relay got from an earlier approval, if any
   * (TIM-165). Granting a lease issues a random token (or keeps the client's,
   * if this TUI issued it) and covers only that token, so another program
   * running as the user can't ride the lease. Tokens are issued, never chosen
   * by the client, so a fake socket listening before the TUI starts learns nothing usable.
   */
  approve(use: AgentUse, client?: string): Promise<Approval> {
    // "ssh" can't be an issued token (those are 43 characters), so it never meets a relay's lease.
    const token = use.ssh ? "ssh" : client && this.#issued.has(client) ? client : undefined;
    // By token; by entry id, so a replaced token under the same name asks again; by method, so a GET lease can't DELETE.
    const keyFor = (owner: string) => `${owner}\n${use.entryId}\n${use.origin}\n${use.method}`;
    if (token) {
      if ((this.#leases.get(keyFor(token)) ?? 0) > this.#now()) {
        return Promise.resolve({ ok: true, via: "lease", client: token });
      }
      this.#leases.delete(keyFor(token));
    }
    if (this.#pending) {
      return Promise.resolve({ ok: false, error: "Another request is waiting for approval" });
    }
    const bucket = token ?? "";
    if (this.#now() < (this.#deniedUntil.get(bucket) ?? 0)) {
      return Promise.resolve({
        ok: false,
        error: "Wardrune refused a request moments ago; try again in a few seconds",
      });
    }
    return new Promise((resolve) => {
      const finish = (result: Approval, cooldown = false) => {
        if (this.#pending !== prompt) return;
        clearTimeout(timer);
        this.#pending = null;
        if (cooldown) this.#deniedUntil.set(bucket, this.#now() + AGENT_DENY_COOLDOWN_MS);
        resolve(result);
        this.#notify();
      };
      const prompt: AgentPrompt = {
        ...use,
        id: ++this.#promptCount,
        leaseHolder: token !== undefined && !use.ssh,
        answer: (leaseMs) => {
          if (leaseMs === null) {
            finish({ ok: false, error: "Denied in Wardrune", refused: "denied" }, true);
            return;
          }
          if (leaseMs <= 0) {
            finish({ ok: true, via: "prompt" });
            return;
          }
          const owner = token ?? randomBytes(32).toString("base64url");
          if (!use.ssh) this.#issued.add(owner);
          this.#leases.set(keyFor(owner), this.#now() + leaseMs);
          finish({ ok: true, via: "prompt", client: owner });
        },
      };
      const timer = setTimeout(
        () =>
          finish(
            {
              ok: false,
              error: `No answer in Wardrune within ${Math.round(this.#timeoutMs / 1_000)} s`,
              refused: "timeout",
            },
            true,
          ),
        this.#timeoutMs,
      );
      this.#pending = prompt;
      this.#cancel = () => finish({ ok: false, error: "Wardrune is locked" });
      this.#notify();
    });
  }

  /** On lock: end every lease and refuse any open prompt. */
  cancel(): void {
    this.#leases.clear();
    this.#issued.clear();
    this.#deniedUntil.clear();
    this.#cancel();
  }

  #notify(): void {
    for (const listener of this.#listeners) listener();
  }
}
