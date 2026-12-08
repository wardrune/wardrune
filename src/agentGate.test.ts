import { describe, expect, it } from "vitest";
import { AGENT_DENY_COOLDOWN_MS, AgentGate, LEASE_CHOICES } from "./agentGate.js";

const use = {
  entryId: "e1",
  name: "github",
  origin: "https://api.github.com",
  method: "GET",
  path: "/user",
  query: "",
};
const FIFTEEN_MIN = LEASE_CHOICES[1].ms;

function gate(timeoutMs = 1_000) {
  let now = 1_000;
  const g = new AgentGate({ timeoutMs, now: () => now });
  return { g, tick: (ms: number) => (now += ms) };
}

describe("AgentGate", () => {
  it("asks, and 'this request only' grants no lease", async () => {
    const { g } = gate();
    const first = g.approve(use);
    expect(g.getPending()).toMatchObject(use);
    g.getPending()?.answer(0);
    expect(await first).toEqual({ ok: true, via: "prompt" });
    void g.approve(use);
    expect(g.getPending()).not.toBeNull();
  });

  /** Ask, grant a 15 min lease, and return the token the gate issued. */
  async function lease(g: AgentGate, client?: string): Promise<string> {
    const first = g.approve(use, client);
    g.getPending()?.answer(FIFTEEN_MIN);
    const approval = await first;
    if (!approval.ok || !approval.client) throw new Error("no lease token");
    return approval.client;
  }

  it("a lease covers later requests with its token to the same credential and origin until it expires", async () => {
    const { g, tick } = gate();
    const token = await lease(g);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await g.approve(use, token)).toEqual({ ok: true, via: "lease", client: token });
    expect(g.getPending()).toBeNull();

    // Another method, or a replaced entry under the same name, asks again.
    for (const other of [
      { ...use, method: "DELETE" },
      { ...use, entryId: "e2" },
    ]) {
      void g.approve(other, token);
      expect(g.getPending()).toMatchObject(other);
      g.getPending()?.answer(0);
    }

    void g.approve({ ...use, origin: "https://other.example" }, token);
    expect(g.getPending()).not.toBeNull();
    g.getPending()?.answer(null);

    tick(FIFTEEN_MIN + 1 + AGENT_DENY_COOLDOWN_MS);
    void g.approve(use, token);
    expect(g.getPending()).toMatchObject(use);
  });

  it("tells the prompt whether the request comes from a relay holding a lease (TIM-167)", async () => {
    const { g } = gate();
    void g.approve(use);
    expect(g.getPending()?.leaseHolder).toBe(false);
    g.getPending()?.answer(0);
    const token = await lease(g);
    // A different method under the same token asks, and says it's the lease holder.
    void g.approve({ ...use, method: "DELETE" }, token);
    expect(g.getPending()?.leaseHolder).toBe(true);
    g.getPending()?.answer(0);
    // A token this TUI never issued isn't trusted.
    void g.approve({ ...use, method: "DELETE" }, "a".repeat(43));
    expect(g.getPending()?.leaseHolder).toBe(false);
  });

  it("a lease covers only the token it issued, never one the client picked (TIM-165)", async () => {
    const { g } = gate();
    const token = await lease(g);
    for (const other of [undefined, "a".repeat(43)]) {
      const asked = g.approve(use, other);
      expect(g.getPending()).toMatchObject(use);
      g.getPending()?.answer(0);
      expect(await asked).toEqual({ ok: true, via: "prompt" });
    }
    expect(await g.approve(use, token)).toMatchObject({ via: "lease" });

    // A client-picked token is replaced by an issued one; an issued one is kept for the next lease.
    expect(await lease(g, "a".repeat(43))).not.toBe("a".repeat(43));
    const deleteLease = g.approve({ ...use, method: "DELETE" }, token);
    g.getPending()?.answer(FIFTEEN_MIN);
    expect(await deleteLease).toMatchObject({ client: token });
  });

  it("one client's refusals don't cool down a client holding a lease (TIM-168)", async () => {
    const { g, tick } = gate();
    const token = await lease(g);
    const DELETE = { ...use, method: "DELETE" };

    // A client without a lease is denied: the shared cooldown starts...
    const denied = g.approve(use);
    g.getPending()?.answer(null);
    expect(await denied).toMatchObject({ refused: "denied" });
    expect((await g.approve(use)).ok).toBe(false);
    expect(g.getPending()).toBeNull();
    // ...but the lease holder still gets a prompt for a new method, and its lease still runs.
    void g.approve(DELETE, token);
    expect(g.getPending()).toMatchObject({ method: "DELETE", leaseHolder: true });
    g.getPending()?.answer(null);
    expect(await g.approve(use, token)).toMatchObject({ ok: true, via: "lease" });

    // The lease holder's own deny cools down only the lease holder.
    expect((await g.approve(DELETE, token)).ok).toBe(false);
    expect(g.getPending()).toBeNull();
    tick(AGENT_DENY_COOLDOWN_MS);
    void g.approve(use);
    expect(g.getPending()).not.toBeNull();
  });

  it("a lease holder isn't blocked by another client's open prompt (TIM-168)", async () => {
    const { g } = gate();
    const token = await lease(g);
    void g.approve({ ...use, entryId: "e2" });
    expect(g.getPending()).toMatchObject({ entryId: "e2" });
    expect(await g.approve(use, token)).toMatchObject({ ok: true, via: "lease" });
  });

  it("deny refuses, then refuses without asking during the cooldown", async () => {
    const { g, tick } = gate();
    const first = g.approve(use);
    g.getPending()?.answer(null);
    expect(await first).toEqual({ ok: false, error: "Denied in Wardrune", refused: "denied" });
    expect((await g.approve(use)).ok).toBe(false);
    expect(g.getPending()).toBeNull();
    tick(AGENT_DENY_COOLDOWN_MS);
    void g.approve(use);
    expect(g.getPending()).not.toBeNull();
  });

  it("refuses a second request while one is waiting", async () => {
    const { g } = gate();
    void g.approve(use);
    expect(await g.approve(use)).toEqual({
      ok: false,
      error: "Another request is waiting for approval",
    });
  });

  it("times out, then refuses without asking during the cooldown", async () => {
    const { g, tick } = gate(10);
    const result = await g.approve(use);
    expect(result).toMatchObject({
      ok: false,
      error: expect.stringContaining("No answer"),
      refused: "timeout",
    });
    expect(g.getPending()).toBeNull();
    expect((await g.approve(use)).ok).toBe(false);
    expect(g.getPending()).toBeNull();
    tick(AGENT_DENY_COOLDOWN_MS);
    void g.approve(use);
    expect(g.getPending()).not.toBeNull();
  });

  it("lock ends every lease and token and refuses the open prompt", async () => {
    const { g } = gate();
    const first = await lease(g);
    const second = await lease(g);
    expect(second).not.toBe(first);
    const waiting = g.approve({ ...use, entryId: "e2" });
    g.cancel();
    expect(await waiting).toEqual({ ok: false, error: "Wardrune is locked" });
    for (const token of [first, second]) {
      void g.approve(use, token);
      expect(g.getPending()).not.toBeNull();
      g.getPending()?.answer(FIFTEEN_MIN);
    }
    // An old token from before the lock is never reused: the new lease issues a fresh one.
    expect(await lease(g, first)).not.toBe(first);
  });
});
