import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { autoBackupConfig } from "./autoBackup.js";
import { getVaultPath, loadVault } from "./vault.js";
import { VaultController } from "./vaultController.js";

describe("auto-backup", () => {
  let home: string;
  let dir: string;
  let today: Date;
  let vault: VaultController;
  const saved = { ...process.env };

  beforeEach(async () => {
    home = await mkdtemp(path.join(os.tmpdir(), "wardrune-"));
    dir = path.join(home, "usb");
    process.env.WARDRUNE_HOME = home;
    process.env.WARDRUNE_BACKUP_DIR = dir;
    process.env.WARDRUNE_BACKUP_KEEP = "2";
    today = new Date("2026-12-01T12:00:00Z");
    vault = new VaultController({ clearClipboard: async () => true, now: () => today });
  });

  afterEach(async () => {
    process.env = { ...saved };
    await rm(home, { recursive: true, force: true });
  });

  const ours = async () =>
    (await readdir(dir)).filter((f) => f.startsWith("wardrune-auto-")).sort();

  it("skips a missing folder without breaking the save, then backs up once it appears", async () => {
    await vault.create("master");
    await vault.add({ type: "note", name: "a", body: "b" });
    expect(vault.getBackupNotice()).toBe("Auto-backup skipped: folder not found");
    expect((await loadVault("master")).payload.entries).toHaveLength(1);

    await mkdir(dir);
    await vault.add({ type: "note", name: "c", body: "d" });
    expect(vault.getBackupNotice()).toBeNull();
    expect(await ours()).toEqual(["wardrune-auto-2026-12-01.json"]);
    expect((await stat(path.join(dir, "wardrune-auto-2026-12-01.json"))).mode & 0o777).toBe(0o600);
  });

  it("writes at most once a day, keeps the newest N, and leaves other files alone", async () => {
    await mkdir(dir);
    await writeFile(path.join(dir, "notes.txt"), "mine");
    await vault.create("master");
    await vault.add({ type: "note", name: "a", body: "b" });
    const first = (await stat(path.join(dir, "wardrune-auto-2026-12-01.json"))).mtimeMs;

    await vault.add({ type: "note", name: "c", body: "d" });
    expect((await stat(path.join(dir, "wardrune-auto-2026-12-01.json"))).mtimeMs).toBe(first);

    for (const day of ["2026-12-02", "2026-12-03"]) {
      today = new Date(`${day}T12:00:00Z`);
      await vault.add({ type: "note", name: day, body: "x" });
    }
    expect(await ours()).toEqual([
      "wardrune-auto-2026-12-02.json",
      "wardrune-auto-2026-12-03.json",
    ]);
    expect(await readdir(dir)).toContain("notes.txt");
  });

  const todays = () => path.join(dir, "wardrune-auto-2026-12-01.json");

  it("verifies a good backup and stamps the time next to the vault", async () => {
    await mkdir(dir);
    await vault.create("master");
    await vault.add({ type: "note", name: "a", body: "b" });
    expect(vault.getBackupNotice()).toBeNull();
    expect(await readFile(path.join(home, "backup-verified"), "utf8")).toBe(
      "2026-12-01T12:00:00.000Z\n",
    );
  });

  it("warns when the newest backup is corrupt", async () => {
    await mkdir(dir);
    await writeFile(todays(), "{not json");
    await vault.create("master");
    await vault.add({ type: "note", name: "a", body: "b" });
    expect(vault.getBackupNotice()).toBe("Backup check failed: newest backup is damaged");
    expect((await loadVault("master")).payload.entries).toHaveLength(1);
  });

  it("warns when the newest backup is out of date or needs an old password", async () => {
    await mkdir(dir);
    await vault.create("master");
    await copyFile(getVaultPath(), todays());
    await vault.add({ type: "note", name: "a", body: "b" });
    expect(vault.getBackupNotice()).toBe("Backup check failed: newest backup is out of date");

    await vault.changeMaster("master", "other");
    await rm(todays());
    await copyFile(getVaultPath(), todays());
    await vault.changeMaster("other", "third");
    expect(vault.getBackupNotice()).toBe(
      "Backup check failed: newest backup needs an old password",
    );
  });

  it("warns when no backup has verified in 30 days, e.g. the folder went missing", async () => {
    await mkdir(dir);
    await vault.create("master");
    await vault.add({ type: "note", name: "a", body: "b" });
    await rm(dir, { recursive: true });

    today = new Date("2026-12-30T12:00:00Z");
    await vault.add({ type: "note", name: "c", body: "d" });
    expect(vault.getBackupNotice()).toBe("Auto-backup skipped: folder not found");

    today = new Date("2026-12-31T12:00:00Z");
    await vault.add({ type: "note", name: "e", body: "f" });
    expect(vault.getBackupNotice()).toBe(
      "Auto-backup skipped: folder not found; No backup verified in 30 days",
    );
  });

  it("reads config from env, off by default", () => {
    expect(autoBackupConfig({})).toBeNull();
    expect(autoBackupConfig({ WARDRUNE_BACKUP_DIR: "/x" })).toEqual({ dir: "/x", keep: 7 });
    expect(autoBackupConfig({ WARDRUNE_BACKUP_DIR: "/x", WARDRUNE_BACKUP_KEEP: "0" })?.keep).toBe(
      7,
    );
  });
});
