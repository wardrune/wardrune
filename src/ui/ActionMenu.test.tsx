import { afterEach, expect, it, vi } from "vitest";
import { ActionMenu } from "./ActionMenu.js";
import { renderInTerminal } from "./fakeTerminal.js";
import { Clickable } from "./mouse.js";

vi.mock("./mouse.js", () => ({
  Clickable: vi.fn(({ children }: Parameters<typeof Clickable>[0]) => children),
}));

let unmount: (() => void) | undefined;
afterEach(() => {
  unmount?.();
  vi.clearAllMocks();
});

function mount() {
  const onClose = vi.fn();
  const onBackup = vi.fn();
  const onRestore = vi.fn();
  const view = renderInTerminal(
    <ActionMenu
      title="Vault"
      items={[
        { label: "Backup", run: onBackup },
        { label: "Restore", run: onRestore },
      ]}
      onClose={onClose}
      onLock={vi.fn()}
    />,
    80,
    24,
  );
  unmount = view.unmount;
  return { ...view, onClose, onBackup, onRestore };
}

it("uses the latest selection when Down and Enter arrive together", async () => {
  const { stdin, frame, onBackup, onRestore } = mount();
  await vi.waitFor(() => expect(frame()).toContain("› Backup"));

  stdin.write("\u001b[B\r");

  await vi.waitFor(() => expect(onRestore).toHaveBeenCalledOnce());
  expect(onBackup).not.toHaveBeenCalled();
});

it("accepts only one click before the menu unmounts", async () => {
  const { frame, onClose, onBackup } = mount();
  await vi.waitFor(() => expect(frame()).toContain("› Backup"));
  const { onClick } = vi.mocked(Clickable).mock.calls[0][0];

  onClick();
  onClick();

  expect(onBackup).toHaveBeenCalledOnce();
  expect(onClose).toHaveBeenCalledOnce();
});

it("shows a disabled item with its note and ignores Enter and click on it", async () => {
  const onClose = vi.fn();
  const onSend = vi.fn();
  const view = renderInTerminal(
    <ActionMenu
      title="Vault"
      items={[{ label: "Send all to iPhone", run: onSend, disabled: "macOS only" }]}
      onClose={onClose}
      onLock={vi.fn()}
    />,
    80,
    24,
  );
  unmount = view.unmount;
  await vi.waitFor(() => expect(view.frame()).toContain("Send all to iPhone — macOS only"));

  view.stdin.write("\r");
  vi.mocked(Clickable).mock.calls[0][0].onClick();
  await new Promise((resolve) => setTimeout(resolve, 25));

  expect(onSend).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
});
