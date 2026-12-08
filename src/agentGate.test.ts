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

  it("a lease covers later requests to the same credential and origin until it expires", async () => {
    const { g, tick } = gate();
    const first = g.approve(use);
    g.getPending()?.answer(FIFTEEN_MIN);
    await first;
    expect(await g.approve(use)).toEqual({ ok: true, via: "lease" });
    expect(g.getPending()).toBeNull();

    // Another method, or a replaced entry under the same name, asks again.
    for (const other of [
      { ...use, method: "DELETE" },
      { ...use, entryId: "e2" },
    ]) {
      void g.approve(other);
      expect(g.getPending()).toMatchObject(other);
      g.getPending()?.answer(0);
    }

    void g.approve({ ...use, origin: "https://other.example" });
    expect(g.getPending()).not.toBeNull();
    g.getPending()?.answer(null);

    tick(FIFTEEN_MIN + 1 + AGENT_DENY_COOLDOWN_MS);
    void g.approve(use);
    expect(g.getPending()).toMatchObject(use);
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

  it("lock ends leases and refuses the open prompt", async () => {
    const { g } = gate();
    const first = g.approve(use);
    g.getPending()?.answer(FIFTEEN_MIN);
    await first;
    const waiting = g.approve({ ...use, entryId: "e2" });
    g.cancel();
    expect(await waiting).toEqual({ ok: false, error: "Wardrune is locked" });
    void g.approve(use);
    expect(g.getPending()).not.toBeNull();
  });
});
