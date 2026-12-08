import { afterEach, expect, it, vi } from "vitest";
import type { AgentLogItem } from "../types.js";
import { AgentActivity } from "./AgentActivity.js";
import { renderInTerminal } from "./fakeTerminal.js";

let unmount: (() => void) | undefined;
afterEach(() => unmount?.());

const row = (path: string, via: AgentLogItem["via"], status: number | null): AgentLogItem => ({
  at: "2026-12-08T10:00:00.000Z",
  name: "github",
  origin: "https://api.github.com",
  method: "GET",
  path,
  status,
  via,
});

it("shows approved, denied and unanswered requests", async () => {
  const view = renderInTerminal(
    <AgentActivity
      log={[row("/ok", "prompt", 200), row("/no", "denied", null), row("/late", "timeout", null)]}
      onBack={vi.fn()}
      onLock={vi.fn()}
    />,
    120,
    24,
  );
  unmount = view.unmount;
  await vi.waitFor(() => expect(view.frame()).toContain("/late no answer"));
  expect(view.frame()).toContain("/no denied");
  expect(view.frame()).toContain("/ok 200 approved");
  expect(view.frame()).not.toContain("failed");
});

it("filters by credential, origin or path and cycles the outcome", async () => {
  const gitlab = {
    ...row("/projects", "lease", 200),
    name: "gitlab",
    origin: "https://gitlab.com",
  };
  const view = renderInTerminal(
    <AgentActivity
      log={[row("/ok", "prompt", 200), row("/no", "denied", null), gitlab]}
      onBack={vi.fn()}
      onLock={vi.fn()}
    />,
    120,
    24,
  );
  unmount = view.unmount;
  await vi.waitFor(() => expect(view.frame()).toContain("outcome all"));
  view.stdin.write("o");
  await vi.waitFor(() => expect(view.frame()).toContain("outcome approved"));
  expect(view.frame()).toContain("/ok 200 approved");
  expect(view.frame()).not.toContain("/no");
  expect(view.frame()).not.toContain("/projects");
  view.stdin.write("o");
  view.stdin.write("o");
  await vi.waitFor(() => expect(view.frame()).toContain("outcome denied"));
  expect(view.frame()).toContain("/no denied");
  expect(view.frame()).not.toContain("/ok");
  view.stdin.write("\u001b");
  await vi.waitFor(() => expect(view.frame()).toContain("outcome all"));
  view.stdin.write("gitlab.c");
  await vi.waitFor(() => expect(view.frame()).toContain("gitlab.c"));
  await vi.waitFor(() => expect(view.frame()).not.toContain("/ok"));
  expect(view.frame()).toContain("/projects 200 lease");
});

it("Esc goes back once no filter is set", async () => {
  const onBack = vi.fn();
  const view = renderInTerminal(
    <AgentActivity log={[row("/ok", "prompt", 200)]} onBack={onBack} onLock={vi.fn()} />,
    120,
    24,
  );
  unmount = view.unmount;
  await vi.waitFor(() => expect(view.frame()).toContain("/ok"));
  view.stdin.write("\u001b");
  await vi.waitFor(() => expect(onBack).toHaveBeenCalled());
});
