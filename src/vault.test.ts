import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  EntryNotFoundError,
  InvalidMasterPasswordError,
  VaultCorruptError,
  VaultExistsError,
  VaultMissingError,
  addEntry,
  backupVault,
  createVault,
  decryptPayload,
  encryptPayload,
  getVaultPath,
  loadVault,
  restoreVault,
  saveVault,
  updateEntry,
} from "./vault.js";

describe("vault crypto", () => {
  it("encrypts and decrypts a payload with the same password", async () => {
    const payload = {
      entries: [
        {
          id: "1",
          name: "mail",
          username: "ada",
          password: "secret",
          url: "https://mail.example",
          createdAt: "2026-01-01T00:00:00.000Z",
        },
      ],
    };

    const envelope = await encryptPayload(payload, "correct horse");
    const unlocked = await decryptPayload(envelope, "correct horse");
    expect(unlocked).toEqual(payload);
    expect(envelope.data).not.toContain("secret");
    expect(envelope.data).not.toContain("ada");
  });

  it("rejects the wrong master password", async () => {
    const envelope = await encryptPayload({ entries: [] }, "right-password");
    await expect(decryptPayload(envelope, "wrong-password")).rejects.toBeInstanceOf(
      InvalidMasterPasswordError,
    );
  });
});

describe("vault files", () => {
  let home: string;
  let previousHome: string | undefined;

  beforeEach(async () => {
    previousHome = process.env.WARDRUNE_HOME;
    home = await mkdtemp(path.join(os.tmpdir(), "wardrune-"));
    process.env.WARDRUNE_HOME = home;
  });

  afterEach(async () => {
    if (previousHome === undefined) {
      delete process.env.WARDRUNE_HOME;
    } else {
      process.env.WARDRUNE_HOME = previousHome;
    }
    await rm(home, { recursive: true, force: true });
  });

  it("creates, saves, and reloads entries", async () => {
    const created = await createVault("master-key");
    const withEntry = addEntry(created, {
      name: "github",
      username: "octo",
      password: "hunter2",
      url: "https://github.com",
    });
    await saveVault(withEntry);

    const file = getVaultPath();
    const info = await stat(file);
    expect(info.mode & 0o777).toBe(0o600);

    const raw = await readFile(file, "utf8");
    expect(raw).not.toContain("hunter2");
    expect(raw).not.toContain("octo");

    const loaded = await loadVault("master-key");
    expect(loaded.payload.entries).toHaveLength(1);
    expect(loaded.payload.entries[0]).toMatchObject({
      name: "github",
      username: "octo",
      password: "hunter2",
      url: "https://github.com",
    });
  });

  it("fails to load with the wrong master password", async () => {
    await createVault("master-key");
    await expect(loadVault("nope")).rejects.toBeInstanceOf(
      InvalidMasterPasswordError,
    );
  });

  it("updates an entry and reloads the change", async () => {
    const created = await createVault("master-key");
    const withEntry = addEntry(created, {
      name: "github",
      username: "octo",
      password: "hunter2",
      url: "https://github.com",
    });
    const existing = withEntry.payload.entries[0];
    const updated = updateEntry(withEntry, existing.id, {
      name: "gh",
      username: "mona",
      password: "letmein",
      url: "https://github.com/mona",
    });
    expect(updated.payload.entries[0]).toMatchObject({
      id: existing.id,
      createdAt: existing.createdAt,
      name: "gh",
      username: "mona",
      password: "letmein",
      url: "https://github.com/mona",
    });
    await saveVault(updated);

    const loaded = await loadVault("master-key");
    expect(loaded.payload.entries).toHaveLength(1);
    expect(loaded.payload.entries[0]).toMatchObject({
      id: existing.id,
      createdAt: existing.createdAt,
      name: "gh",
      username: "mona",
      password: "letmein",
      url: "https://github.com/mona",
    });
  });

  it("rejects an unknown entry id", async () => {
    const created = await createVault("master-key");
    expect(() =>
      updateEntry(created, "missing", {
        name: "x",
        username: "",
        password: "p",
        url: "",
      }),
    ).toThrow(EntryNotFoundError);
  });

  it("copies the encrypted vault and restores it elsewhere", async () => {
    const created = await createVault("master-key");
    const withEntry = addEntry(created, {
      name: "github",
      username: "octo",
      password: "hunter2",
      url: "https://github.com",
    });
    await saveVault(withEntry);

    const backup = path.join(home, "offsite", "wardrune-vault.json");
    const written = await backupVault(backup);
    expect(written).toBe(path.resolve(backup));

    const original = await readFile(getVaultPath(), "utf8");
    const copied = await readFile(backup, "utf8");
    expect(copied).toBe(original);
    expect(copied).not.toContain("hunter2");
    expect(copied).not.toContain("octo");

    const info = await stat(backup);
    expect(info.mode & 0o777).toBe(0o600);

    const previousHome = process.env.WARDRUNE_HOME;
    const restoredHome = await mkdtemp(path.join(os.tmpdir(), "wardrune-restore-"));
    process.env.WARDRUNE_HOME = restoredHome;
    try {
      await restoreVault(backup);
      const loaded = await loadVault("master-key");
      expect(loaded.payload.entries).toHaveLength(1);
      expect(loaded.payload.entries[0]).toMatchObject({
        name: "github",
        username: "octo",
        password: "hunter2",
      });
    } finally {
      process.env.WARDRUNE_HOME = previousHome;
      await rm(restoredHome, { recursive: true, force: true });
    }
  });

  it("errors when backing up a missing vault", async () => {
    await expect(backupVault(path.join(home, "nope.json"))).rejects.toBeInstanceOf(
      VaultMissingError,
    );
  });

  it("rejects a garbage restore file", async () => {
    const garbage = path.join(home, "garbage.json");
    await writeFile(garbage, "not-json\n");
    await expect(restoreVault(garbage)).rejects.toBeInstanceOf(VaultCorruptError);

    const wrongVersion = path.join(home, "wrong.json");
    await writeFile(
      wrongVersion,
      `${JSON.stringify({
        version: 2,
        kdf: "scrypt",
        salt: "YQ==",
        iv: "YQ==",
        authTag: "YQ==",
        data: "YQ==",
      })}\n`,
    );
    await expect(restoreVault(wrongVersion)).rejects.toBeInstanceOf(VaultCorruptError);
  });

  it("does not overwrite an existing vault without force", async () => {
    await createVault("keep-me");
    const otherHome = await mkdtemp(path.join(os.tmpdir(), "wardrune-other-"));
    try {
      const previous = process.env.WARDRUNE_HOME;
      process.env.WARDRUNE_HOME = otherHome;
      await createVault("other-key");
      const otherVault = await readFile(getVaultPath(), "utf8");
      process.env.WARDRUNE_HOME = previous;

      const backup = path.join(home, "other-vault.json");
      await writeFile(backup, otherVault);

      await expect(restoreVault(backup)).rejects.toBeInstanceOf(VaultExistsError);
      const kept = await loadVault("keep-me");
      expect(kept.payload.entries).toEqual([]);

      await restoreVault(backup, { force: true });
      await expect(loadVault("keep-me")).rejects.toBeInstanceOf(
        InvalidMasterPasswordError,
      );
      const overwritten = await loadVault("other-key");
      expect(overwritten.payload.entries).toEqual([]);
    } finally {
      await rm(otherHome, { recursive: true, force: true });
    }
  });
});
