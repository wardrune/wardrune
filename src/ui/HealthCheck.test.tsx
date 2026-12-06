import { afterEach, expect, it, vi } from "vitest";
import type { VaultEntry } from "../types.js";
import { renderInTerminal } from "./fakeTerminal.js";
import { HealthCheck } from "./HealthCheck.js";

let unmount: (() => void) | undefined;
afterEach(() => unmount?.());

const recent = new Date().toISOString();
function login(name: string, password: string): VaultEntry {
  return { type: "password", id: name, name, username: "", password, url: "", createdAt: recent };
}

it("lists flagged entries by name without secrets and opens one to edit", async () => {
  const onEdit = vi.fn();
  const view = renderInTerminal(
    <HealthCheck
      entries={[
        login("Mail", "hunter2"),
        login("Bank", "hunter2"),
        login("Safe", "Xq7!vR2#mL9$wT4&"),
      ]}
      onEdit={onEdit}
      onBack={vi.fn()}
      onLock={vi.fn()}
    />,
    100,
    24,
  );
  unmount = view.unmount;
  await vi.waitFor(() => expect(view.frame()).toContain("› Mail"));
  expect(view.frame()).toContain("reused with Bank · weak");
  expect(view.frame()).not.toContain("Safe");
  expect(view.frame()).not.toContain("hunter2");

  view.stdin.write("\u001b[B");
  await vi.waitFor(() => expect(view.frame()).toContain("› Bank"));
  view.stdin.write("\r");
  await vi.waitFor(() => expect(onEdit).toHaveBeenCalledWith("Bank"));
});

it("says when nothing is flagged", async () => {
  const view = renderInTerminal(
    <HealthCheck entries={[]} onEdit={vi.fn()} onBack={vi.fn()} onLock={vi.fn()} />,
    80,
    24,
  );
  unmount = view.unmount;
  await vi.waitFor(() => expect(view.frame()).toContain("No reused, weak or old passwords."));
});
