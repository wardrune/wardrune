import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { render } from "ink-testing-library";
import { expect, it, vi } from "vitest";
import { VaultController } from "../vaultController.js";
import { App } from "./App.js";

vi.mock("./mouse.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./mouse.js")>()),
  enableMouseTracking: vi.fn(),
  disableMouseTracking: vi.fn(),
}));

const tick = () => new Promise((resolve) => setTimeout(resolve, 45));

it("keeps Unlock visible when a pending entry save completes after idle lock", async () => {
  const home = await mkdtemp(join(tmpdir(), "wardrune-app-"));
  vi.stubEnv("WARDRUNE_HOME", home);
  vi.stubEnv("WARDRUNE_IDLE_LOCK_MS", "250");
  const vault = new VaultController({ clearClipboard: async () => {} });
  let view: ReturnType<typeof render> | undefined;
  try {
    await vault.create("test-only");
    vault.lock();
    let finishSave!: () => void;
    const pendingSave = new Promise<void>((resolve) => {
      finishSave = resolve;
    });
    const save = vi.spyOn(vault, "add").mockReturnValue(pendingSave);
    const app = render(<App controller={vault} />);
    view = app;
    await tick();
    app.stdin.write("test-only");
    await tick();
    app.stdin.write("\r");
    await vi.waitFor(() => expect(app.lastFrame()).toContain("Entries"));
    await tick();
    for (const key of ["a", "\t", "Test entry", "\u0007", "\u0013"]) {
      app.stdin.write(key);
      await tick();
    }
    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(vault.getSession()).toBeNull(), { timeout: 2200 });
    await vi.waitFor(() => expect(app.lastFrame()).toContain("Enter unlock"));

    finishSave();
    await tick();
    expect(app.lastFrame()).toContain("Enter unlock");
    expect(app.lastFrame()).not.toContain("Entry saved");
  } finally {
    view?.unmount();
    vi.unstubAllEnvs();
    await rm(home, { force: true, recursive: true });
  }
});
