import { render } from "ink-testing-library";
import { expect, it, vi } from "vitest";
import { ChangeMasterPassword } from "./ChangeMasterPassword.js";
import { Setup } from "./Setup.js";

const tick = () => new Promise((resolve) => setTimeout(resolve, 45));
const TOO_SHORT = "Master password must be at least 12 characters";

async function type(view: ReturnType<typeof render>, keys: string[]) {
  for (const key of keys) {
    view.stdin.write(key);
    await tick();
  }
}

it("Setup refuses an 11-character master password and accepts 12", async () => {
  const onCreated = vi.fn();
  const view = render(<Setup onCreated={onCreated} onRestore={vi.fn()} />);
  try {
    await tick();
    await type(view, ["abcdefghij🔑", "\r", "abcdefghij🔑", "\r"]);
    expect(view.lastFrame()).toContain(TOO_SHORT);
    expect(onCreated).not.toHaveBeenCalled();

    await type(view, ["k", "\t", "k", "\r"]);
    await vi.waitFor(() => expect(onCreated).toHaveBeenCalledExactlyOnceWith("abcdefghij🔑k"));
  } finally {
    view.unmount();
  }
});

it("ChangeMasterPassword refuses an 11-character new password and accepts 12", async () => {
  const onSave = vi.fn();
  const view = render(<ChangeMasterPassword onCancel={vi.fn()} onSave={onSave} />);
  try {
    await tick();
    await type(view, ["old", "\r", "abcdefghijk", "\r", "abcdefghijk", "\r"]);
    expect(view.lastFrame()).toContain(TOO_SHORT);
    expect(onSave).not.toHaveBeenCalled();

    await type(view, ["l", "\t", "l", "\r"]);
    await vi.waitFor(() =>
      expect(onSave).toHaveBeenCalledExactlyOnceWith("old", "abcdefghijkl", {
        keyfile: undefined,
        yubikey: false,
      }),
    );
  } finally {
    view.unmount();
  }
});

it("ChangeMasterPassword passes a keyfile and YubiKey choice", async () => {
  const onSave = vi.fn();
  const view = render(<ChangeMasterPassword onCancel={vi.fn()} onSave={onSave} />);
  try {
    await tick();
    const pass = "abcdefghijkl";
    await type(view, ["old", "\t", pass, "\t", pass, "\t", "/usb/key", "\t", "y", "\r"]);
    await vi.waitFor(() =>
      expect(onSave).toHaveBeenCalledExactlyOnceWith("old", pass, {
        keyfile: "/usb/key",
        yubikey: true,
      }),
    );
  } finally {
    view.unmount();
  }
});

it("ChangeMasterPassword won't drop a keyfile on a blank field; none removes it", async () => {
  const onSave = vi.fn();
  const view = render(
    <ChangeMasterPassword onCancel={vi.fn()} onSave={onSave} factors={["keyfile"]} />,
  );
  try {
    await tick();
    const pass = "abcdefghijkl";
    await type(view, ["old", "\t", pass, "\t", pass, "\r"]);
    expect(view.lastFrame()).toContain("Enter the keyfile path");
    expect(onSave).not.toHaveBeenCalled();

    await type(view, ["none", "\r"]);
    await vi.waitFor(() =>
      expect(onSave).toHaveBeenCalledExactlyOnceWith("old", pass, {
        keyfile: undefined,
        yubikey: false,
      }),
    );
  } finally {
    view.unmount();
  }
});
