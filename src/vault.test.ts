import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  EntryNotFoundError,
  InvalidMasterPasswordError,
  addEntry,
  createVault,
  decryptPayload,
  encryptPayload,
  getVaultPath,
  loadVault,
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
});
