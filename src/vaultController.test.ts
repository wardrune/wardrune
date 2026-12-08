import crypto from "node:crypto";
import * as fsIO from "node:fs/promises";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseWardruneExport } from "./importers/wardrune.js";
import { DEFAULT_SEQUENCE } from "./secretSequence.js";
import type { EntryFields } from "./types.js";
import * as vaultIO from "./vault.js";
import { ExportExistsError, InvalidMasterPasswordError, backupVault, loadVault } from "./vault.js";
import { SessionLockedError, VaultController } from "./vaultController.js";

vi.mock("node:fs/promises", { spy: true });
vi.mock("./yubikey.js", () => ({ challengeResponse: async () => Buffer.alloc(20, 7) }));

const github: EntryFields = {
  type: "password",
  name: "github",
  username: "octo",
  password: "hunter2",
  url: "https://github.com",
};

const note: EntryFields = { type: "note", name: "recovery", body: "codes" };

describe("VaultController", () => {
  let home: string;
  let previousHome: string | undefined;
  let clearClipboard: ReturnType<typeof vi.fn<() => Promise<unknown>>>;
  let vault: VaultController;

  beforeEach(async () => {
    previousHome = process.env.WARDRUNE_HOME;
    home = await mkdtemp(path.join(os.tmpdir(), "wardrune-"));
    process.env.WARDRUNE_HOME = home;
    clearClipboard = vi.fn(() => Promise.resolve(true));
    vault = new VaultController({ clearClipboard });
  });

  afterEach(async () => {
    if (previousHome === undefined) {
      delete process.env.WARDRUNE_HOME;
    } else {
      process.env.WARDRUNE_HOME = previousHome;
    }
    await rm(home, { recursive: true, force: true });
  });

  const entries = () => vault.getSession()?.payload.entries ?? [];

  it("opens an inner vault that survives reloads, lock and change-master", async () => {
    await vault.create("master");
    await vault.add(github);
    expect(vault.hasSecret()).toBe(false);
    await vault.openSecret("inner");
    expect(vault.hasSecret()).toBe(true);
    await vault.secretAdd(note);
    expect(vault.getSecret()?.entries.map((entry) => entry.name)).toEqual(["recovery"]);
    expect(entries().map((entry) => entry.name)).toEqual(["github"]);

    vault.lock();
    expect(vault.getSecret()).toBeNull();
    await vault.unlock("master");
    await expect(vault.openSecret("wrong")).rejects.toBeInstanceOf(InvalidMasterPasswordError);
    expect(vault.getSecret()).toBeNull();

    await vault.changeMaster("master", "master2");
    await vault.openSecret("inner");
    expect(vault.getSecret()?.entries.map((entry) => entry.name)).toEqual(["recovery"]);
  });

  it("unlocks with a keyfile and YubiKey, keeps the inner vault, zeroes factors on lock", async () => {
    const keyfile = path.join(home, "usb.key");
    await writeFile(keyfile, "keyfile bytes");
    await vault.create("master");
    await vault.openSecret("inner");
    await vault.secretAdd(note);
    await vault.changeMaster("master", "master", { keyfile, yubikey: true });
    const factor = vault.getSession()?.factor;
    expect(factor?.names).toEqual(["keyfile", "yubikey"]);

    // Export re-checks the password with the held factor material: no keyfile needed.
    await vault.exportEntries("master", path.join(home, "export.json"));

    vault.lock();
    await vault.idle();
    expect(factor?.bytes.every((byte) => byte === 0)).toBe(true);
    await expect(vault.unlock("master")).rejects.toBeInstanceOf(vaultIO.KeyfileReadError);
    await vault.unlock("master", { keyfile });
    await vault.openSecret("inner");
    expect(vault.getSecret()?.entries.map((entry) => entry.name)).toEqual(["recovery"]);
  });

  it("moves passwords, notes and bookmarks in one way, never API keys", async () => {
    await vault.create("master");
    await vault.add(github);
    await vault.add(note);
    await vault.add({ type: "apiKey", name: "stripe", key: "sk", url: "" });
    await vault.openSecret("inner");
    const [password, recovery, apiKey] = entries();

    await vault.moveToSecret(password.id);
    await vault.moveToSecret(recovery.id);
    await expect(vault.moveToSecret(apiKey.id)).rejects.toBeInstanceOf(Error);

    expect(entries().map((entry) => entry.name)).toEqual(["stripe"]);
    expect(vault.getSecret()?.entries).toEqual([password, recovery]);
    const reloaded = await loadVault("master");
    expect(reloaded.payload.entries.map((entry) => entry.name)).toEqual(["stripe"]);
  });

  it("keeps no main-vault history of an entry moved to the inner vault", async () => {
    await vault.create("master");
    await vault.add(github);
    const [entry] = entries();
    await vault.update(entry.id, { ...github, username: "renamed" });
    await vault.openSecret("inner");
    await vault.moveToSecret(entry.id);
    expect(vault.getSession()?.payload.versions).toBeUndefined();
    expect((await loadVault("master")).payload.versions).toBeUndefined();
  });

  it("restores an edited and a deleted entry, and saves it", async () => {
    await vault.create("master");
    await vault.add(github);
    const [entry] = entries();
    await vault.update(entry.id, { ...github, password: "imported-junk" });
    const [edit] = vault.getSession()?.payload.versions ?? [];
    await vault.restoreVersion(edit);
    expect(entries()[0]).toMatchObject({
      id: entry.id,
      createdAt: entry.createdAt,
      password: github.password,
    });

    await vault.remove(entry.id);
    const [deleted] = vault.getSession()?.payload.versions ?? [];
    await vault.restoreVersion(deleted);
    expect((await loadVault("master")).payload.entries[0]).toMatchObject({
      id: entry.id,
      password: github.password,
    });
  });

  it("saves a custom sequence only from inside the inner vault", async () => {
    const keys = ["left", "right", "up", "up", "down", "down", "z"];
    await vault.create("master");
    expect(vault.usesDefaultSequence()).toBe(true);
    await expect(vault.setSecretSequence(keys)).rejects.toBeInstanceOf(SessionLockedError);
    await vault.openSecret("inner");
    await expect(vault.setSecretSequence(["up"])).rejects.toThrow(/arrow/);
    await vault.setSecretSequence(keys);
    expect(vault.secretSequence()).toEqual(keys);

    vault.lock();
    await vault.unlock("master");
    expect(vault.secretSequence()).toEqual(keys);
    expect(vault.usesDefaultSequence()).toBe(false);
    await vault.changeMaster("master", "master2");
    expect((await loadVault("master2")).payload.sequence).toEqual(keys);

    const dest = path.join(home, "export.json");
    await vault.exportEntries("master2", dest);
    expect(await readFile(dest, "utf8")).not.toContain("sequence");
  });

  it("keeps the plain look setting inside the inner vault only", async () => {
    await vault.create("master");
    await expect(vault.setSecretPlainLook(true)).rejects.toBeInstanceOf(SessionLockedError);
    await vault.openSecret("inner");
    expect(vault.getSecret()?.plainLook).toBe(false);
    await vault.setSecretPlainLook(true);
    await vault.secretAdd(note);
    vault.lock();
    await vault.unlock("master");
    expect(vault.getSession()?.payload.plainLook).toBeUndefined();
    await vault.openSecret("inner");
    expect(vault.getSecret()?.plainLook).toBe(true);
    expect(vault.getSecret()?.entries.map((entry) => entry.name)).toEqual(["recovery"]);
    await vault.setSecretPlainLook(false);
    expect(vault.getSecret()?.plainLook).toBe(false);
  });

  it("remembers a skipped sequence offer", async () => {
    await vault.create("master");
    await expect(vault.skipSequenceOffer()).rejects.toBeInstanceOf(SessionLockedError);
    await vault.openSecret("inner");
    await vault.skipSequenceOffer();
    vault.lock();
    await vault.unlock("master");
    expect(vault.usesDefaultSequence()).toBe(false);
    expect(vault.secretSequence()).toEqual(DEFAULT_SEQUENCE);
  });

  it("opens an existing inner vault by passphrase alone, never creating one", async () => {
    await vault.create("master");
    expect(await vault.tryOpenSecret("inner")).toBe(false);
    expect(vault.hasSecret()).toBe(false);

    await vault.openSecret("inner");
    vault.closeSecret();
    expect(await vault.tryOpenSecret("master")).toBe(false);
    expect(vault.getSecret()).toBeNull();
    expect(await vault.tryOpenSecret("inner")).toBe(true);
    expect(vault.getSecret()).not.toBeNull();
  });

  it("never lets the master password become or stand in for the inner passphrase", async () => {
    await vault.create("master");
    await expect(vault.openSecret("master")).rejects.toBeInstanceOf(InvalidMasterPasswordError);
    expect(vault.hasSecret()).toBe(false);

    // An older vault may already share them: the fallback must leave Change master alone.
    const session = vault.getSession();
    if (!session) throw new Error("unlocked");
    const { entries, sealKey } = await vaultIO.openSecret(session.payload, "master");
    await vaultIO.saveVault({
      ...session,
      payload: vaultIO.sealSecret(session.payload, entries, sealKey),
    });
    vault.lock();
    await vault.unlock("master");
    expect(vault.hasSecret()).toBe(true);
    expect(await vault.tryOpenSecret("master")).toBe(false);
    expect(vault.getSecret()).toBeNull();
  });

  it("never writes inner entries to a plaintext export", async () => {
    await vault.create("master");
    await vault.openSecret("inner");
    await vault.secretAdd(github);
    const dest = path.join(home, "export.json");
    await vault.exportEntries("master", dest);
    const text = await readFile(dest, "utf8");
    expect(text).not.toContain("github");
    expect(text).not.toContain("secret");
  });

  it("creates, adds, and persists entries", async () => {
    await vault.create("master");
    await vault.add(github);
    expect(entries().map((entry) => entry.name)).toEqual(["github"]);

    const reloaded = await loadVault("master");
    expect(reloaded.payload.entries).toEqual(entries());
  });

  it("notifies subscribers on every session change", async () => {
    const listener = vi.fn();
    const unsubscribe = vault.subscribe(listener);
    await vault.create("master");
    await vault.add(github);
    vault.lock();
    expect(listener).toHaveBeenCalledTimes(3);
    unsubscribe();
    await vault.unlock("master");
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it("applies back-to-back mutations started without awaiting", async () => {
    await vault.create("master");
    await vault.add(github);
    await vault.add(note);
    const [first, second] = entries();

    await Promise.all([vault.togglePin(first.id), vault.togglePin(second.id)]);
    expect(entries().every((entry) => entry.pinned === true)).toBe(true);

    await Promise.all([vault.togglePin(first.id), vault.togglePin(first.id)]);
    expect(entries().find((entry) => entry.id === first.id)?.pinned).toBe(true);

    const reloaded = await loadVault("master");
    expect(reloaded.payload.entries).toEqual(entries());
  });

  it("update keeps id, createdAt, and pinned", async () => {
    await vault.create("master");
    await vault.add(github);
    const [before] = entries();
    await vault.togglePin(before.id);

    await vault.update(before.id, { ...github, name: "github work" });
    const [after] = entries();
    expect(after).toMatchObject({
      id: before.id,
      createdAt: before.createdAt,
      pinned: true,
      name: "github work",
    });
  });

  it("removes entries", async () => {
    await vault.create("master");
    await vault.add(github);
    await vault.remove(entries()[0].id);
    expect(entries()).toEqual([]);
    expect((await loadVault("master")).payload.entries).toEqual([]);
  });

  it("rejects change-master with the wrong current password and keeps the session", async () => {
    await vault.create("master");
    await expect(vault.changeMaster("nope", "next")).rejects.toBeInstanceOf(
      InvalidMasterPasswordError,
    );
    expect(vault.getSession()).not.toBeNull();

    await vault.changeMaster("master", "next");
    await expect(loadVault("master")).rejects.toBeInstanceOf(InvalidMasterPasswordError);
    await expect(loadVault("next")).resolves.toBeDefined();
  });

  it("lock drops the session, clears the clipboard, and blocks writes", async () => {
    await vault.create("master");
    expect(vault.lock()).toBe("unlock");
    expect(vault.getSession()).toBeNull();
    expect(clearClipboard).toHaveBeenCalledTimes(1);
    await expect(vault.add(github)).rejects.toBeInstanceOf(SessionLockedError);
  });

  it("keeps a derived key, not the master password, and saves without scrypt", async () => {
    await vault.create("master");
    const session = vault.getSession();
    expect(session && "masterPassword" in session).toBe(false);
    expect(JSON.stringify(session)).not.toContain('master"');
    const scrypt = vi.spyOn(crypto, "scrypt");
    try {
      await vault.add(github);
      expect(scrypt).not.toHaveBeenCalled();
    } finally {
      scrypt.mockRestore();
    }
    expect((await loadVault("master")).payload.entries).toHaveLength(1);
  });

  it("zeroes the key on lock only after a queued write has saved with it", async () => {
    await vault.create("master");
    const key = vault.getSession()?.key;
    const pending = vault.add(github);
    vault.lock();
    await pending;
    await vault.idle();
    expect(key?.every((byte) => byte === 0)).toBe(true);
    expect((await loadVault("master")).payload.entries.map((e) => e.name)).toEqual(["github"]);
  });

  it("holds the inner vault's key, not its passphrase, and seals without scrypt", async () => {
    await vault.create("master");
    await vault.openSecret("inner-phrase");
    const secret = vault.getSecret();
    expect(secret && "passphrase" in secret).toBe(false);
    expect(JSON.stringify(secret)).not.toContain("inner-phrase");
    const scrypt = vi.spyOn(crypto, "scrypt");
    try {
      await vault.secretAdd(note);
      expect(scrypt).not.toHaveBeenCalled();
    } finally {
      scrypt.mockRestore();
    }
  });

  it("zeroes the inner key on close and lock once the queue is idle", async () => {
    await vault.create("master");
    await vault.openSecret("inner-phrase");
    await vault.secretAdd(note);
    const closedKey = vault.getSecret()?.sealKey.key;
    vault.closeSecret();
    await vault.idle();
    expect(closedKey?.every((byte) => byte === 0)).toBe(true);

    await vault.openSecret("inner-phrase");
    expect(vault.getSecret()?.entries.map((entry) => entry.name)).toEqual(["recovery"]);
    const lockedKey = vault.getSecret()?.sealKey.key;
    vault.lock();
    await vault.idle();
    expect(lockedKey?.every((byte) => byte === 0)).toBe(true);
  });

  it("zeroes the old key after change-master", async () => {
    await vault.create("master");
    const oldKey = vault.getSession()?.key;
    await vault.changeMaster("master", "next-master");
    expect(oldKey?.every((byte) => byte === 0)).toBe(true);
    await vault.add(github);
    expect((await loadVault("next-master")).payload.entries).toHaveLength(1);
  });

  it("a write that finishes after lock does not re-open the session", async () => {
    await vault.create("master");
    const pending = vault.add(github);
    vault.lock();
    await pending.catch(() => undefined);
    expect(vault.getSession()).toBeNull();
  });

  it("exports the unlocked session only after the master password matches", async () => {
    await vault.create("master");
    await vault.add(github);
    const dest = path.join(home, "export.json");

    await expect(vault.exportEntries("nope", dest)).rejects.toBeInstanceOf(
      InvalidMasterPasswordError,
    );
    await expect(readFile(dest, "utf8")).rejects.toThrow();
    expect(vault.getSession()).not.toBeNull();

    const written = await vault.exportEntries("master", dest);
    expect(parseWardruneExport(await readFile(written, "utf8"))).toEqual(entries());

    await writeFile(dest, "keep\n");
    await expect(vault.exportEntries("master", dest)).rejects.toBeInstanceOf(ExportExistsError);
    expect(await readFile(dest, "utf8")).toBe("keep\n");
  });

  it("rejects export while locked", async () => {
    await vault.create("master");
    vault.lock();
    await expect(
      vault.exportEntries("master", path.join(home, "export.json")),
    ).rejects.toBeInstanceOf(SessionLockedError);
  });

  it("previews and imports entries parsed elsewhere (.env)", async () => {
    await vault.create("master");
    const fields = {
      type: "apiKey" as const,
      name: "GITHUB_TOKEN",
      key: "ghp_0123456789",
      url: "https://api.github.com",
      tags: ["agent"],
    };
    const preview = await vault.previewImport({ items: [{ row: 1, fields }], skipped: [] });
    expect(preview.counts.apiKey).toBe(1);
    await vault.importEntries(preview);
    expect(entries()[0]).toMatchObject(fields);
  });

  it("previews without saving, then appends with one write and fresh IDs", async () => {
    await vault.create("master");
    await vault.add(github);
    const original = entries()[0];
    const src = path.join(home, "import.json");
    await vault.exportEntries("master", src);
    const before = await readFile(path.join(home, "vault.json"), "utf8");
    const save = vi.spyOn(vaultIO, "saveVault");
    try {
      const preview = await vault.previewImport(src);
      expect(preview.duplicates).toEqual([1]);
      expect(save).not.toHaveBeenCalled();
      expect(await readFile(path.join(home, "vault.json"), "utf8")).toBe(before);
      // The reviewed data is kept in memory, never re-read on confirmation.
      await writeFile(src, "changed source");
      await vault.importEntries(preview);
      expect(save).toHaveBeenCalledTimes(1);
      expect(entries()[0]).toEqual(original);
      expect(entries()[1]).toMatchObject(github);
      expect(entries()[1].id).not.toBe(original.id);
      expect((await loadVault("master")).payload.entries).toEqual(entries());
    } finally {
      save.mockRestore();
    }
  });

  it("leaves memory and disk unchanged when an import save fails", async () => {
    await vault.create("master");
    const src = path.join(home, "import.csv");
    await writeFile(src, "name,username,password,url,notes\nLogin,user,secret,,notes");
    const preview = await vault.previewImport(src);
    const before = await readFile(path.join(home, "vault.json"), "utf8");
    const save = vi.spyOn(vaultIO, "saveVault").mockRejectedValueOnce(new Error("SOURCE_SECRET"));
    try {
      await expect(vault.importEntries(preview)).rejects.toThrow(
        "Could not save import. Vault unchanged.",
      );
      expect(entries()).toEqual([]);
      expect(await readFile(path.join(home, "vault.json"), "utf8")).toBe(before);
    } finally {
      save.mockRestore();
    }
  });

  it("keeps the original encrypted file when atomic rename fails", async () => {
    await vault.create("master");
    const src = path.join(home, "import.csv");
    await writeFile(src, "name,username,password,url,notes\nLogin,user,secret,,notes");
    const preview = await vault.previewImport(src);
    const before = await readFile(path.join(home, "vault.json"), "utf8");
    const rename = vi
      .spyOn(fsIO, "rename")
      .mockClear()
      .mockRejectedValueOnce(new Error("SOURCE_SECRET"));
    try {
      await expect(vault.importEntries(preview)).rejects.toThrow("Could not save import");
      expect(rename).toHaveBeenCalledOnce();
      expect(entries()).toEqual([]);
      expect(await readFile(path.join(home, "vault.json"), "utf8")).toBe(before);
      expect((await fsIO.readdir(home)).some((name) => name.endsWith(".tmp"))).toBe(false);
    } finally {
      rename.mockRestore();
    }
  });

  it("rejects locked or stale previews and skips writes for empty imports", async () => {
    const src = path.join(home, "import.csv");
    await writeFile(src, "name,username,password,url,notes\nLogin,user,secret,,notes");
    await expect(vault.previewImport(src)).rejects.toBeInstanceOf(SessionLockedError);
    await vault.create("master");
    const stale = await vault.previewImport(src);
    await vault.add(note);
    await expect(vault.importEntries(stale)).rejects.toThrow("Vault changed");
    const locked = await vault.previewImport(src);
    vault.lock();
    await vault.unlock("master");
    await expect(vault.importEntries(locked)).rejects.toBeInstanceOf(SessionLockedError);
    await writeFile(src, "name,username,password,url,notes\nEmpty,,,,");
    const preview = await vault.previewImport(src);
    const save = vi.spyOn(vaultIO, "saveVault");
    try {
      await vault.importEntries(preview);
      expect(save).not.toHaveBeenCalled();
    } finally {
      save.mockRestore();
    }
  });

  it("persists imported password notes, tags, and pins", async () => {
    await vault.create("master");
    const src = path.join(home, "import.json");
    await writeFile(
      src,
      JSON.stringify({
        format: "wardrune-export",
        version: 1,
        entries: [{ ...github, notes: "private notes", tags: ["work"], pinned: true }],
      }),
    );
    await vault.importEntries(await vault.previewImport(src));
    expect((await loadVault("master")).payload.entries[0]).toMatchObject({
      ...github,
      notes: "private notes",
      tags: ["work"],
      pinned: true,
    });
  });

  it("restore replaces the vault and locks", async () => {
    await vault.create("old");
    const backup = path.join(home, "backup.json");
    await backupVault(backup);
    await vault.add(github);

    await vault.restore(backup, { force: true });
    expect(vault.getSession()).toBeNull();
    await vault.unlock("old");
    expect(entries()).toEqual([]);
  });

  it("a write queued before lock still persists but does not reopen the session", async () => {
    await vault.create("master");
    await vault.add(github);
    const [entry] = entries();

    const first = vault.togglePin(entry.id);
    const second = vault.add(note);
    vault.lock();
    await Promise.all([first, second]);

    expect(vault.getSession()).toBeNull();
    const reloaded = await loadVault("master");
    expect(reloaded.payload.entries.map((item) => item.name)).toEqual(["github", "recovery"]);
    expect(reloaded.payload.entries[0].pinned).toBe(true);
  });

  it("unlock waits for queued writes and never receives them", async () => {
    await vault.create("master");
    const pending = vault.add(github);
    vault.lock();
    const unlocked = vault.unlock("master");
    await Promise.all([pending, unlocked]);

    // The new unlock loaded the file after the save, so it sees the entry.
    expect(entries().map((item) => item.name)).toEqual(["github"]);

    // A later write from the new unlock builds on that, not on a stale copy.
    await vault.add(note);
    expect((await loadVault("master")).payload.entries).toHaveLength(2);
  });

  it("rejects writes requested while locked", async () => {
    await expect(vault.add(github)).rejects.toBeInstanceOf(SessionLockedError);
  });

  it("idle resolves after queued writes finish, even failed ones", async () => {
    await vault.create("master");
    const done: string[] = [];
    void vault.add(github).then(() => done.push("add"));
    void vault.remove("missing").catch(() => done.push("remove failed"));
    await vault.idle();
    expect(done).toEqual(["add", "remove failed"]);
  });
});

describe("VaultController attachments", () => {
  let home: string;
  let previousHome: string | undefined;

  beforeEach(async () => {
    previousHome = process.env.WARDRUNE_HOME;
    home = await mkdtemp(path.join(os.tmpdir(), "wardrune-"));
    process.env.WARDRUNE_HOME = home;
  });

  afterEach(async () => {
    if (previousHome === undefined) delete process.env.WARDRUNE_HOME;
    else process.env.WARDRUNE_HOME = previousHome;
    await rm(home, { recursive: true, force: true });
  });

  it("seals a file, keeps it across edit and reload, saves it 0600 and removes it", async () => {
    const vault = new VaultController({ clearClipboard: () => Promise.resolve(true) });
    await vault.create("master");
    await vault.add(note);
    const id = vault.getSession()?.payload.entries[0].id ?? "";
    const src = path.join(home, "id_ed25519");
    const bytes = Buffer.from([0, 1, 2, 255, 10]);
    await writeFile(src, bytes);

    await vault.attach(id, src);
    await vault.update(id, { ...note, body: "edited" });
    const vaultFile = await readFile(path.join(home, "vault.json"), "utf8");
    expect(vaultFile).not.toContain(bytes.toString("base64"));

    const reloaded = (await loadVault("master")).payload.entries[0];
    expect(reloaded.attachments).toEqual([
      expect.objectContaining({ name: "id_ed25519", size: 5, data: bytes.toString("base64") }),
    ]);
    const attachmentId = reloaded.attachments?.[0].id ?? "";

    const out = path.join(home, "out", "key");
    await vault.saveAttachment(id, attachmentId, out);
    expect(await readFile(out)).toEqual(bytes);
    expect((await fsIO.stat(out)).mode & 0o777).toBe(0o600);
    await expect(vault.saveAttachment(id, attachmentId, out)).rejects.toBeInstanceOf(
      ExportExistsError,
    );

    await vault.removeAttachment(id, attachmentId);
    expect((await loadVault("master")).payload.entries[0].attachments).toBeUndefined();
  });

  it("rejects files over the cap without saving", async () => {
    const vault = new VaultController({ clearClipboard: () => Promise.resolve(true) });
    await vault.create("master");
    await vault.add(note);
    const id = vault.getSession()?.payload.entries[0].id ?? "";
    const big = path.join(home, "big");
    await writeFile(big, Buffer.alloc(vaultIO.MAX_ATTACHMENT_BYTES + 1));
    await expect(vault.attach(id, big)).rejects.toBeInstanceOf(vaultIO.AttachmentTooLargeError);
    await expect(vault.attach(id, path.join(home, "missing"))).rejects.toBeInstanceOf(
      vaultIO.AttachmentReadError,
    );
    expect(vault.getSession()?.payload.entries[0].attachments).toBeUndefined();
  });
});

describe("VaultController agent broker", () => {
  const TOKEN = "ghp_SECRETvalue1234567890";
  let home: string;
  let previousHome: string | undefined;
  let vault: VaultController;
  let runs: number;

  beforeEach(async () => {
    previousHome = process.env.WARDRUNE_HOME;
    home = await mkdtemp(path.join(os.tmpdir(), "wardrune-"));
    process.env.WARDRUNE_HOME = home;
    runs = 0;
    vault = new VaultController({
      clearClipboard: () => Promise.resolve(true),
      agentCurl: async (_args, stdin) => {
        runs += 1;
        return { code: 0, stdout: `${stdin}\n200`, stderr: "" };
      },
    });
    await vault.create("master");
    await vault.add({
      type: "apiKey",
      name: "github",
      key: TOKEN,
      url: "https://api.github.com",
      tags: ["agent"],
    });
  });

  afterEach(async () => {
    if (previousHome === undefined) delete process.env.WARDRUNE_HOME;
    else process.env.WARDRUNE_HOME = previousHome;
    await rm(home, { recursive: true, force: true });
  });

  const use = (client?: string) =>
    vault.agentRequest({
      v: 1,
      type: "agent-use",
      ...(client === undefined ? {} : { client }),
      credential: "github",
      method: "GET",
      url: "https://api.github.com/user?per_page=1",
      headers: { Authorization: "Bearer {{github}}" },
    });

  it("runs a leased request while another client's prompt is open (TIM-168)", async () => {
    const first = use();
    await vi.waitFor(() => expect(vault.agentGate.getPending()).not.toBeNull());
    vault.agentGate.getPending()?.answer(15 * 60_000);
    const { client } = (await first) as { client: string };

    // Another program asks and leaves its prompt open; the lease holder still runs.
    const other = vault.agentRequest({
      v: 1,
      type: "agent-use",
      credential: "github",
      method: "DELETE",
      url: "https://api.github.com/repos/x",
      headers: {},
    });
    await vi.waitFor(() => expect(vault.agentGate.getPending()?.method).toBe("DELETE"));
    expect(await use(client)).toMatchObject({ ok: true, status: 200 });
    vault.agentGate.getPending()?.answer(null);
    expect(await other).toMatchObject({ ok: false, error: "Denied in Wardrune" });
    expect(runs).toBe(2);
  });

  it("an approved request waits for a running one instead of failing (TIM-168)", async () => {
    let finishFirst = () => {};
    const order: string[] = [];
    vault = new VaultController({
      clearClipboard: () => Promise.resolve(true),
      agentCurl: async (args, stdin) => {
        const url = args[args.length - 1];
        order.push(`start ${url}`);
        if (url.endsWith("/slow")) await new Promise<void>((resolve) => (finishFirst = resolve));
        order.push(`end ${url}`);
        return { code: 0, stdout: `${stdin}\n200`, stderr: "" };
      },
    });
    await vault.unlock("master");
    const ask = (path: string) =>
      vault.agentRequest({
        v: 1,
        type: "agent-use",
        credential: "github",
        method: "GET",
        url: `https://api.github.com${path}`,
        headers: {},
      });
    const slow = ask("/slow");
    await vi.waitFor(() => expect(vault.agentGate.getPending()).not.toBeNull());
    vault.agentGate.getPending()?.answer(0);
    await vi.waitFor(() => expect(order).toEqual(["start https://api.github.com/slow"]));

    const next = ask("/next");
    await vi.waitFor(() => expect(vault.agentGate.getPending()?.path).toBe("/next"));
    vault.agentGate.getPending()?.answer(0);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(order).toHaveLength(1); // waiting, not refused
    finishFirst();
    expect(await slow).toMatchObject({ ok: true });
    expect(await next).toMatchObject({ ok: true, status: 200 });
    expect(order).toEqual([
      "start https://api.github.com/slow",
      "end https://api.github.com/slow",
      "start https://api.github.com/next",
      "end https://api.github.com/next",
    ]);
  });

  it("runs nothing until approved in the TUI", async () => {
    const reply = use();
    await vi.waitFor(() => expect(vault.agentGate.getPending()).not.toBeNull());
    expect(runs).toBe(0);
    vault.agentGate.getPending()?.answer(null);
    expect(await reply).toEqual({ ok: false, error: "Denied in Wardrune" });
    expect(runs).toBe(0);
    expect(vault.agentLog().map((item) => [item.path, item.status, item.via])).toEqual([
      ["/user", null, "denied"],
    ]);
    // Kept across lock (the vault parser accepts refusals), and a cooldown refusal isn't logged.
    expect(await use()).toMatchObject({ ok: false, error: expect.stringContaining("moments ago") });
    vault.lock();
    await vault.unlock("master");
    expect(vault.agentLog().map((item) => item.via)).toEqual(["denied"]);
  });

  it("logs approved uses without secrets, keeps the log across lock, and lock ends the lease", async () => {
    const first = use();
    await vi.waitFor(() => expect(vault.agentGate.getPending()).not.toBeNull());
    vault.agentGate.getPending()?.answer(15 * 60_000);
    const granted = (await first) as { ok: true; status: number; client: string };
    expect(granted).toMatchObject({ ok: true, status: 200, client: expect.any(String) });
    expect(await use(granted.client)).toMatchObject({ ok: true, status: 200 });
    expect(vault.agentLog().map((item) => [item.path, item.status, item.via])).toEqual([
      ["/user", 200, "prompt"],
      ["/user", 200, "lease"],
    ]);

    vault.lock();
    await vault.unlock("master");
    expect(vault.agentLog()).toHaveLength(2);
    expect(JSON.stringify(vault.agentLog())).not.toContain(TOKEN);
    expect(await readFile(path.join(home, "vault.json"), "utf8")).not.toContain("api.github.com");

    const afterLock = use(granted.client);
    await vi.waitFor(() => expect(vault.agentGate.getPending()).not.toBeNull());
    vault.agentGate.getPending()?.answer(null);
    await afterLock;
  });

  it("refuses outside an entry's limits with no prompt, logs it, and a lease can't widen them (TIM-177)", async () => {
    const entry = vault.getSession()?.payload.entries[0];
    if (entry?.type !== "apiKey") throw new Error("no entry");
    const { id, createdAt: _c, ...fields } = entry;
    await vault.update(id, { ...fields, agentMethods: ["GET"], agentPaths: ["/user"] });
    vault.lock();
    await vault.unlock("master");
    expect(vault.getSession()?.payload.entries[0]).toMatchObject({
      agentMethods: ["GET"],
      agentPaths: ["/user"],
    });

    // A lease for GET /user...
    const first = use();
    await vi.waitFor(() => expect(vault.agentGate.getPending()?.paths).toEqual(["/user"]));
    vault.agentGate.getPending()?.answer(15 * 60_000);
    const { client } = (await first) as { client: string };
    // ...doesn't reach another path or method, and neither asks.
    const ask = (method: string, url: string) =>
      vault.agentRequest({
        v: 1,
        type: "agent-use",
        client,
        credential: "github",
        method,
        url,
        headers: {},
      });
    expect(await ask("GET", "https://api.github.com/user/../repos/x")).toMatchObject({
      ok: false,
      error: "github may only reach /user",
    });
    expect(await ask("DELETE", "https://api.github.com/user")).toMatchObject({ ok: false });
    expect(vault.agentGate.getPending()).toBeNull();
    expect(runs).toBe(1);
    // The second refusal falls in the first one's cooldown, so a loop can't flood the log.
    expect(vault.agentLog().map((item) => [item.method, item.path, item.status, item.via])).toEqual(
      [
        ["GET", "/user", 200, "prompt"],
        ["GET", "/repos/x", null, "blocked"],
      ],
    );
  });

  it("keeps a returned token as a short-lived credential that expires and is dropped on lock (TIM-181)", async () => {
    const ACCESS = "gho_ACCESStoken0987654321";
    let clock = Date.parse("2026-12-09T00:00:00Z");
    const sent: string[] = [];
    vault = new VaultController({
      clearClipboard: () => Promise.resolve(true),
      now: () => new Date(clock),
      agentCurl: async (_args, stdin) => {
        sent.push(stdin);
        return { code: 0, stdout: `${JSON.stringify({ access_token: ACCESS })}\n200`, stderr: "" };
      },
    });
    await vault.unlock("master");
    const [entry] = vault.getSession()?.payload.entries ?? [];
    await vault.update(entry.id, { ...entry, agentReturns: ["access_token"] });
    const ask = (credential: string) => {
      const reply = vault.agentRequest({
        v: 1,
        type: "agent-use",
        credential,
        method: "GET",
        url: "https://api.github.com/user",
        headers: { Authorization: `Bearer {{${credential}}}` },
      });
      return vi
        .waitFor(() => expect(vault.agentGate.getPending()).not.toBeNull())
        .then(() => vault.agentGate.getPending()?.answer(0))
        .then(() => reply);
    };
    const first = await ask("github");
    expect(JSON.stringify(first)).not.toContain(ACCESS);
    expect(first).toMatchObject({ ok: true, derived: ["github.access_token"] });
    expect(await vault.agentRequest({ v: 1, type: "agent-list" })).toMatchObject({
      credentials: [
        { name: "github" },
        {
          name: "github.access_token",
          host: "https://api.github.com",
          expires: "2026-12-09T00:15:00.000Z",
        },
      ],
    });
    expect(await ask("github.access_token")).toMatchObject({ ok: true });
    expect(sent[1]).toBe(`Authorization: Bearer ${ACCESS}\n`);
    expect(vault.agentLog().map((item) => item.name)).toEqual(["github", "github.access_token"]);
    expect(JSON.stringify(vault.getSession()?.payload)).not.toContain(ACCESS);

    // Expired: unknown again, before any prompt.
    clock += 15 * 60_000;
    expect(
      await vault.agentRequest({
        v: 1,
        type: "agent-use",
        credential: "github.access_token",
        method: "GET",
        url: "https://api.github.com/user",
        headers: {},
      }),
    ).toEqual({ ok: false, error: "No such agent credential" });

    // Lock drops a fresh one too.
    clock += 20_000; // past the deny cooldown
    await ask("github");
    vault.lock();
    await vault.unlock("master");
    expect(vault.getSession()?.payload.entries[0].agentReturns).toEqual(["access_token"]);
    expect(await vault.agentRequest({ v: 1, type: "agent-list" })).toEqual({
      ok: true,
      credentials: [{ name: "github", host: "https://api.github.com" }],
    });
  });
});

describe("VaultController SSH agent (TIM-179)", () => {
  let home: string;
  let previousHome: string | undefined;
  let vault: VaultController;

  beforeEach(async () => {
    previousHome = process.env.WARDRUNE_HOME;
    home = await mkdtemp(path.join(os.tmpdir(), "wardrune-"));
    process.env.WARDRUNE_HOME = home;
    vault = new VaultController({ clearClipboard: () => Promise.resolve(true) });
    await vault.create("master");
    await vault.add({ ...note, name: "deploy", tags: ["ssh-agent"] });
    const src = path.join(home, "id_ed25519");
    const { privateKey } = crypto.generateKeyPairSync("ed25519");
    await writeFile(src, privateKey.export({ type: "pkcs8", format: "pem" }));
    await vault.attach(vault.getSession()?.payload.entries[0].id ?? "", src);
  });

  afterEach(async () => {
    if (previousHome === undefined) delete process.env.WARDRUNE_HOME;
    else process.env.WARDRUNE_HOME = previousHome;
    await rm(home, { recursive: true, force: true });
  });

  const data = Buffer.from("SSHSIG\0\0\0\x03git");

  it("signs only after approval, honours a lease, logs each use, and stops on lock", async () => {
    const [key] = vault.sshIdentities();
    expect(key.name).toBe("deploy");

    const once = vault.sshSign(key.blob, data, 0);
    await vi.waitFor(() => expect(vault.agentGate.getPending()?.path).toBe("sign git data"));
    vault.agentGate.getPending()?.answer(0);
    expect((await once)?.subarray(4, 15).toString()).toBe("ssh-ed25519");

    const leased = vault.sshSign(key.blob, data, 0);
    await vi.waitFor(() => expect(vault.agentGate.getPending()).not.toBeNull());
    vault.agentGate.getPending()?.answer(15 * 60_000);
    expect(await leased).not.toBeNull();

    // The lease covers the next signature without a prompt.
    expect(await vault.sshSign(key.blob, data, 0)).not.toBeNull();
    expect(vault.agentLog().map((item) => [item.method, item.path, item.via])).toEqual([
      ["SSH", "sign git data", "prompt"],
      ["SSH", "sign git data", "prompt"],
      ["SSH", "sign git data", "lease"],
    ]);

    vault.lock();
    expect(vault.sshIdentities()).toEqual([]);
    expect(await vault.sshSign(key.blob, data, 0)).toBeNull();
  });

  it("refuses keys it doesn't hold without prompting, and a denied signature", async () => {
    expect(await vault.sshSign(Buffer.from("other"), data, 0)).toBeNull();
    expect(vault.agentGate.getPending()).toBeNull();

    const [key] = vault.sshIdentities();
    const denied = vault.sshSign(key.blob, data, 0);
    await vi.waitFor(() => expect(vault.agentGate.getPending()).not.toBeNull());
    vault.agentGate.getPending()?.answer(null);
    expect(await denied).toBeNull();
    expect(vault.agentLog().at(-1)?.via).toBe("denied");
  });
});
