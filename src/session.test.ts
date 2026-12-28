import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lockSession } from "./session.js";
import { addEntry, createVault, getVaultPath, loadVault, saveVault } from "./vault.js";

describe("lockSession", () => {
  let home: string;
  let previousHome: string | undefined;

  beforeEach(async () => {
    previousHome = process.env.WARDRUNE_HOME;
    home = await mkdtemp(path.join(os.tmpdir(), "wardrune-"));
    process.env.WARDRUNE_HOME = home;
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    if (previousHome === undefined) {
      delete process.env.WARDRUNE_HOME;
    } else {
      process.env.WARDRUNE_HOME = previousHome;
    }
    await rm(home, { recursive: true, force: true });
  });

  it("drops the session and points back at Unlock without writing the vault", async () => {
    const spies = {
      log: vi.spyOn(console, "log").mockImplementation(() => {}),
      error: vi.spyOn(console, "error").mockImplementation(() => {}),
      info: vi.spyOn(console, "info").mockImplementation(() => {}),
      debug: vi.spyOn(console, "debug").mockImplementation(() => {}),
    };

    const created = await createVault("master-key");
    const withEntry = addEntry(created, {
      type: "password",
      name: "github",
      username: "octo-cat",
      password: "hunter2",
      url: "https://github.com",
    });
    await saveVault(withEntry);
    const before = await readFile(getVaultPath(), "utf8");

    const locked = lockSession();
    expect(locked.screen).toBe("unlock");
    expect(locked.session).toBeNull();
    expect(JSON.stringify(locked)).not.toContain("master-key");
    expect(JSON.stringify(locked)).not.toContain("hunter2");
    expect(JSON.stringify(locked)).not.toContain("octo-cat");

    const after = await readFile(getVaultPath(), "utf8");
    expect(after).toBe(before);
    expect(after).not.toContain("hunter2");
    expect(after).not.toContain("octo-cat");
    expect(after).not.toContain("master-key");

    const reopened = await loadVault("master-key");
    expect(reopened.payload.entries).toHaveLength(1);
    expect(reopened.payload.entries[0]).toMatchObject({
      type: "password",
      name: "github",
      username: "octo-cat",
      password: "hunter2",
    });

    expect(spies.log).not.toHaveBeenCalled();
    expect(spies.error).not.toHaveBeenCalled();
    expect(spies.info).not.toHaveBeenCalled();
    expect(spies.debug).not.toHaveBeenCalled();
  });
});
