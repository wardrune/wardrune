import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { acquireInstanceLock, getLockPath } from "./instanceLock.js";
import { VaultLockedError } from "./vault.js";

describe("acquireInstanceLock", () => {
  let home: string;
  let previousHome: string | undefined;

  beforeEach(async () => {
    previousHome = process.env.WARDRUNE_HOME;
    home = await mkdtemp(path.join(os.tmpdir(), "wardrune-"));
    process.env.WARDRUNE_HOME = path.join(home, "nested");
  });

  afterEach(async () => {
    if (previousHome === undefined) {
      delete process.env.WARDRUNE_HOME;
    } else {
      process.env.WARDRUNE_HOME = previousHome;
    }
    await rm(home, { recursive: true, force: true });
  });

  it("creates the vault dir, writes our pid, and releases", async () => {
    const release = acquireInstanceLock();
    expect((await readFile(getLockPath(), "utf8")).trim()).toBe(String(process.pid));
    release();
    expect(existsSync(getLockPath())).toBe(false);
    release();
  });

  it("refuses a second holder while the first is alive", () => {
    const release = acquireInstanceLock();
    try {
      expect(() => acquireInstanceLock()).toThrow(VaultLockedError);
    } finally {
      release();
    }
    acquireInstanceLock()();
  });

  it("reclaims a lock left by a dead process", async () => {
    const dead = spawnSync(process.execPath, ["-e", ""]).pid;
    const release = acquireInstanceLock();
    release();
    await writeFile(getLockPath(), `${dead}\n`);

    const reclaimed = acquireInstanceLock();
    expect((await readFile(getLockPath(), "utf8")).trim()).toBe(String(process.pid));
    reclaimed();
  });

  it("reclaims an empty or garbage lock file", async () => {
    acquireInstanceLock()();
    await writeFile(getLockPath(), "");
    acquireInstanceLock()();
  });

  it("release leaves a lock that someone else now holds", async () => {
    const release = acquireInstanceLock();
    await writeFile(getLockPath(), "1\n");
    release();
    expect(existsSync(getLockPath())).toBe(true);
  });
});
