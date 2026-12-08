import { afterEach, expect, it, vi } from "vitest";
import { AgentPrompt } from "./AgentPrompt.js";
import { renderInTerminal } from "./fakeTerminal.js";

let unmount: (() => void) | undefined;
afterEach(() => unmount?.());

const prompt = {
  entryId: "e1",
  name: "github",
  origin: "https://api.github.com",
  method: "GET",
  path: "/user",
  query: "",
  id: 1,
  leaseHolder: false,
  answer: vi.fn(),
};

it("shows the relay fingerprint and whether it already holds a lease (TIM-167)", async () => {
  const view = renderInTerminal(
    <AgentPrompt
      prompt={{ ...prompt, relay: "3f9c-1a7e-2b04", leaseHolder: true }}
      onLock={vi.fn()}
    />,
    100,
    30,
  );
  unmount = view.unmount;
  await vi.waitFor(() => expect(view.frame()).toContain("relay 3f9c-1a7e-2b04"));
  expect(view.frame()).toContain("Same relay as a lease you granted earlier");
});

it("says when a client sent no relay id, and claims no lease", async () => {
  const view = renderInTerminal(<AgentPrompt prompt={prompt} onLock={vi.fn()} />, 100, 30);
  unmount = view.unmount;
  await vi.waitFor(() => expect(view.frame()).toContain("From an unidentified client"));
  expect(view.frame()).not.toContain("Same relay");
});

it("shows the entry's limits, and says a lease stays inside them (TIM-177)", async () => {
  const view = renderInTerminal(
    <AgentPrompt
      prompt={{ ...prompt, methods: ["GET"], paths: ["/user", "/repos/me/*"] }}
      onLock={vi.fn()}
    />,
    100,
    30,
  );
  unmount = view.unmount;
  await vi.waitFor(() => expect(view.frame()).toContain("Limited to GET on /user, /repos/me/*"));
  expect(view.frame()).toMatch(/within its\s+path limits/);
});

it("words an SSH signature as a key and what it signs (TIM-179)", async () => {
  const view = renderInTerminal(
    <AgentPrompt
      prompt={{
        ...prompt,
        ssh: true,
        name: "deploy",
        origin: "ssh-agent",
        method: "SSH",
        path: "log in as git",
      }}
      onLock={vi.fn()}
    />,
    100,
    30,
  );
  unmount = view.unmount;
  await vi.waitFor(() => expect(view.frame()).toContain("To log in as git"));
  expect(view.frame()).toContain("SSH signature");
  expect(view.frame()).toContain("never leaves Wardrune");
  expect(view.frame()).not.toContain("unidentified client");
});
