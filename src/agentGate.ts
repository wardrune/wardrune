/** What an agent asks to do; shown in the TUI prompt. The audit log keeps all but `entryId` and `query`. */
export type AgentUse = {
  entryId: string;
  name: string;
  origin: string;
  method: string;
  path: string;
  /** `?...` or empty; shown, never logged. */
  query: string;
};

/** A `use_credential` call waiting for the user's answer in the terminal. */
export type AgentPrompt = AgentUse & {
  /** Lease length in ms (0 = this request only), or null to deny. */
  answer: (leaseMs: number | null) => void;
};

export type Approval =
  | { ok: true; via: "prompt" | "lease" }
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
 * for that entry, origin and method. A deny or timeout pauses prompts briefly, so a
 * retrying agent can't keep the prompt up. Leases live in memory; `cancel()` (on lock)
 * drops them and answers any open prompt.
 */
export class AgentGate {
  #pending: AgentPrompt | null = null;
  #cancel: () => void = () => {};
  #deniedUntil = 0;
  readonly #leases = new Map<string, number>();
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

  approve(use: AgentUse): Promise<Approval> {
    // By entry id, so a replaced token under the same name asks again; by method, so a GET lease can't DELETE.
    const key = `${use.entryId}\n${use.origin}\n${use.method}`;
    if ((this.#leases.get(key) ?? 0) > this.#now()) {
      return Promise.resolve({ ok: true, via: "lease" });
    }
    this.#leases.delete(key);
    if (this.#pending) {
      return Promise.resolve({ ok: false, error: "Another request is waiting for approval" });
    }
    if (this.#now() < this.#deniedUntil) {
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
        if (cooldown) this.#deniedUntil = this.#now() + AGENT_DENY_COOLDOWN_MS;
        resolve(result);
        this.#notify();
      };
      const prompt: AgentPrompt = {
        ...use,
        answer: (leaseMs) => {
          if (leaseMs === null) {
            finish({ ok: false, error: "Denied in Wardrune", refused: "denied" }, true);
            return;
          }
          if (leaseMs > 0) this.#leases.set(key, this.#now() + leaseMs);
          finish({ ok: true, via: "prompt" });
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
    this.#cancel();
  }

  #notify(): void {
    for (const listener of this.#listeners) listener();
  }
}
