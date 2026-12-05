import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { acquireInstanceLock, getLockPath, processStartTime } from "./instanceLock.js";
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

  const owner = async () => JSON.parse(await readFile(getLockPath(), "utf8")) as { pid: number };

  it("creates the vault dir, writes our pid, and releases", async () => {
    const release = acquireInstanceLock();
    expect((await owner()).pid).toBe(process.pid);
    expect(await readdir(path.dirname(getLockPath()))).toEqual(["wardrune.lock"]);
    release();
    expect(existsSync(getLockPath())).toBe(false);
    release();
  });

  it("refuses a second holder while the first is alive", () => {
    const release = acquireInstanceLock();
    try {
      expect(() => acquireInstanceLock()).toThrow(VaultLockedError);
      expect(() => acquireInstanceLock()).toThrow(getLockPath());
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
    expect((await owner()).pid).toBe(process.pid);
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

  it("treats a legacy bare-pid lock held by a live process as held", async () => {
    acquireInstanceLock()();
    await writeFile(getLockPath(), `${process.pid}\n`);
    expect(() => acquireInstanceLock()).toThrow(VaultLockedError);
  });

  it.runIf(processStartTime(process.pid) !== undefined)(
    "reclaims a lock whose pid now belongs to a different process",
    async () => {
      acquireInstanceLock()();
      // Our live pid, but a start time that is not ours: the pid was reused.
      await writeFile(getLockPath(), `${JSON.stringify({ pid: process.pid, start: "1" })}\n`);
      const release = acquireInstanceLock();
      expect((await owner()).pid).toBe(process.pid);
      release();
      expect(await readdir(path.dirname(getLockPath()))).toEqual([]);
    },
  );

  it("lets exactly one of many simultaneous processes take the lock", async () => {
    const script = [
      'import { acquireInstanceLock } from "./src/instanceLock.ts";',
      "try {",
      "  const release = acquireInstanceLock();",
      '  process.stdout.write("OK");',
      "  setTimeout(release, 1500);",
      "} catch (err) {",
      '  process.stdout.write(err.name === "VaultLockedError" ? "LOCKED" : "ERR " + err.message);',
      "}",
    ].join("\n");
    const run = () =>
      new Promise<string>((resolve, reject) => {
        const child = spawn(
          process.execPath,
          ["--import", "tsx", "--input-type=module", "-e", script],
          { cwd: process.cwd(), env: process.env, stdio: ["ignore", "pipe", "inherit"] },
        );
        let out = "";
        child.stdout.on("data", (chunk: Buffer) => {
          out += chunk.toString();
        });
        child.on("error", reject);
        child.on("close", () => resolve(out));
      });

    const results = await Promise.all(Array.from({ length: 8 }, run));
    expect(results.filter((result) => result === "OK")).toHaveLength(1);
    expect(results.filter((result) => result === "LOCKED")).toHaveLength(7);
  }, 30_000);
});
