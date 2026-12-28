import crypto from "node:crypto";
import { chmod, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fsControl = vi.hoisted(() => ({ failRename: false }));

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    rename: async (...args: Parameters<typeof actual.rename>) => {
      if (fsControl.failRename) {
        throw Object.assign(new Error("simulated crash before rename"), { code: "EIO" });
      }
      return actual.rename(...args);
    },
  };
});
vi.mock("./yubikey.js", async () => {
  const { createHmac } = await import("node:crypto");
  return {
    challengeResponse: vi.fn(async (challenge: Buffer) =>
      createHmac("sha1", "test-yubikey-secret").update(challenge).digest(),
    ),
  };
});
import { challengeResponse } from "./yubikey.js";
import { generatePassword } from "./password.js";
import type { VaultEntry, VaultSession } from "./types.js";
import {
  BackupNotFoundError,
  BackupReadError,
  EntryNotFoundError,
  ExportExistsError,
  ExportReadError,
  ExportTargetError,
  InvalidMasterPasswordError,
  KeyfileReadError,
  VaultAccessError,
  VaultCorruptError,
  VaultExistsError,
  VaultMissingError,
  addEntry,
  backupVault,
  changeMasterPassword,
  createVault,
  decryptPayload,
  deleteEntry,
  deletedVersions,
  ENTRY_VERSION_LIMIT,
  ENTRY_VERSION_MAX_AGE_MS,
  entryVersions,
  forgetVersions,
  restoreVersion,
  agentLogText,
  encryptPayload,
  exportAgentLog,
  exportVault,
  getVaultPath,
  loadVault,
  normalizeEntry,
  plainText,
  restoreVault,
  saveVault,
  setEntryPinned,
  updateEntry,
  vaultFactors,
} from "./vault.js";
import { parseWardruneExport } from "./importers/wardrune.js";
import { VaultController } from "./vaultController.js";

describe("vault crypto", () => {
  it("encrypts and decrypts a payload with the same password", async () => {
    const payload = {
      entries: [
        {
          id: "1",
          type: "password" as const,
          name: "mail",
          username: "ada-lee",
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
    expect(envelope.data).not.toContain("ada-lee");
  });

  it("rejects the wrong master password", async () => {
    const envelope = await encryptPayload({ entries: [] }, "right-password");
    await expect(decryptPayload(envelope, "wrong-password")).rejects.toBeInstanceOf(
      InvalidMasterPasswordError,
    );
  });

  it("normalizes legacy password entries missing type", async () => {
    const legacy = {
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
    const envelope = await encryptPayload(legacy as never, "correct horse");
    const unlocked = await decryptPayload(envelope, "correct horse");
    expect(unlocked.entries[0]).toMatchObject({
      type: "password",
      name: "mail",
      username: "ada",
      password: "secret",
    });
  });
});

describe("normalizeEntry", () => {
  it("maps api key and note shapes", () => {
    expect(
      normalizeEntry({
        id: "a",
        type: "apiKey",
        name: "openai",
        key: "sk-test",
        url: "https://api.openai.com",
        createdAt: "2026-01-01T00:00:00.000Z",
      }),
    ).toMatchObject({
      type: "apiKey",
      name: "openai",
      key: "sk-test",
    });
    expect(
      normalizeEntry({
        id: "b",
        type: "note",
        name: "wifi",
        body: "guest network\npw inside",
        createdAt: "2026-01-01T00:00:00.000Z",
      }),
    ).toMatchObject({
      type: "note",
      name: "wifi",
      body: "guest network\npw inside",
    });
  });

  it("keeps a valid API key expiry date and drops a bad one (TIM-182)", () => {
    const raw = {
      id: "a",
      type: "apiKey",
      name: "openai",
      key: "sk-test",
      url: "",
      createdAt: "2026-01-01T00:00:00.000Z",
    };
    expect(normalizeEntry({ ...raw, expiresAt: "2027-03-31" })).toMatchObject({
      expiresAt: "2027-03-31",
    });
    expect(normalizeEntry({ ...raw, expiresAt: "soon" })).not.toHaveProperty("expiresAt");
    expect(normalizeEntry(raw)).not.toHaveProperty("expiresAt");
  });

  it("keeps pinned true and treats anything else as unpinned", () => {
    expect(
      normalizeEntry({
        id: "a",
        type: "password",
        name: "mail",
        username: "ada",
        password: "secret",
        url: "",
        createdAt: "2026-01-01T00:00:00.000Z",
        pinned: true,
      }).pinned,
    ).toBe(true);
    expect(
      normalizeEntry({
        id: "b",
        type: "password",
        name: "mail",
        username: "ada",
        password: "secret",
        url: "",
        createdAt: "2026-01-01T00:00:00.000Z",
        pinned: false,
      }).pinned,
    ).toBeUndefined();
    expect(
      normalizeEntry({
        id: "c",
        type: "note",
        name: "wifi",
        body: "x",
        createdAt: "2026-01-01T00:00:00.000Z",
        pinned: "yes",
      }).pinned,
    ).toBeUndefined();
  });

  it("normalizes bookmarks: unknown site → other, non-string links dropped", () => {
    expect(
      normalizeEntry({
        id: "d",
        type: "bookmark",
        name: "follows",
        site: "myspace",
        links: ["@a", 3, "b", null],
        createdAt: "2026-01-01T00:00:00.000Z",
        pinned: true,
      }),
    ).toEqual({
      id: "d",
      type: "bookmark",
      name: "follows",
      site: "other",
      links: ["@a", "b"],
      createdAt: "2026-01-01T00:00:00.000Z",
      pinned: true,
    });
  });

  it("keeps a valid custom site template on other and drops a bad one", () => {
    const bookmark = (site: string, template: unknown) =>
      normalizeEntry({ id: "c", type: "bookmark", name: "m", site, template, links: ["a"] });
    expect(bookmark("other", "https://ex.com/{u}")).toMatchObject({
      template: "https://ex.com/{u}",
    });
    expect(bookmark("other", "file:///{u}")).not.toHaveProperty("template");
    expect(bookmark("x", "https://ex.com/{u}")).not.toHaveProperty("template");
  });

  it("normalizes tags and ignores anything that is not a list of strings", () => {
    expect(
      normalizeEntry({
        id: "t",
        type: "apiKey",
        name: "k",
        key: "s",
        url: "",
        createdAt: "2026-01-01T00:00:00.000Z",
        tags: [" Work ", "banking", "WORK", "", 1, null],
      }).tags,
    ).toEqual(["work", "banking"]);
    expect(
      normalizeEntry({
        id: "u",
        type: "note",
        name: "n",
        body: "b",
        createdAt: "2026-01-01T00:00:00.000Z",
      }).tags,
    ).toBeUndefined();
    expect(
      normalizeEntry({
        id: "v",
        type: "password",
        name: "n",
        username: "",
        password: "p",
        url: "",
        createdAt: "2026-01-01T00:00:00.000Z",
        tags: "work",
      }).tags,
    ).toBeUndefined();
  });

  it("rejects a bookmark without a links array", () => {
    expect(() =>
      normalizeEntry({ id: "e", type: "bookmark", name: "x", site: "tiktok", links: "@a" }),
    ).toThrow(VaultCorruptError);
  });

  it("converts a note to a bookmark in place, keeping id, createdAt, and pin", () => {
    const note: VaultEntry = {
      id: "n1",
      type: "note",
      name: "TikTok",
      body: "@a\nb",
      createdAt: "2026-01-01T00:00:00.000Z",
      pinned: true,
    };
    const session: VaultSession = {
      key: Buffer.alloc(32),
      kdf: { N: 16_384, r: 8, p: 1 },
      salt: "s",
      payload: { entries: [note] },
    };
    const next = updateEntry(session, "n1", {
      type: "bookmark",
      name: "TikTok",
      site: "tiktok",
      links: ["@a", "b"],
    });
    expect(next.payload.entries).toEqual([
      {
        id: "n1",
        type: "bookmark",
        name: "TikTok",
        site: "tiktok",
        links: ["@a", "b"],
        createdAt: "2026-01-01T00:00:00.000Z",
        pinned: true,
      },
    ]);
  });
});

describe("entry versions", () => {
  const note = (body: string) => ({ type: "note" as const, name: "plan", body });
  const start = (): VaultSession => ({
    key: Buffer.alloc(32),
    kdf: { N: 16_384, r: 8, p: 1 },
    salt: "s",
    payload: {
      entries: [
        { id: "n1", type: "note", name: "plan", body: "v0", createdAt: "2026-01-01T00:00:00.000Z" },
      ],
    },
  });

  afterEach(() => vi.useRealTimers());

  it("keeps the last versions of each entry and drops old ones", () => {
    let session = start();
    for (let i = 1; i <= ENTRY_VERSION_LIMIT + 3; i++)
      session = updateEntry(session, "n1", note(`v${i}`));
    const bodies = entryVersions(session.payload, "n1").map(
      (v) => v.entry.type === "note" && v.entry.body,
    );
    expect(bodies).toHaveLength(ENTRY_VERSION_LIMIT);
    expect(bodies[0]).toBe(`v${ENTRY_VERSION_LIMIT + 2}`);

    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + ENTRY_VERSION_MAX_AGE_MS + 1000);
    session = updateEntry(session, "n1", note("later"));
    expect(entryVersions(session.payload, "n1")).toHaveLength(1);
  });

  it("saves nothing for an edit that changes nothing", () => {
    expect(updateEntry(start(), "n1", note("v0")).payload.versions).toBeUndefined();
  });

  it("restores an edited entry with its id and createdAt, saving the current state", () => {
    let session = updateEntry(start(), "n1", note("bad import"));
    session = restoreVersion(session, entryVersions(session.payload, "n1")[0]);
    expect(session.payload.entries).toEqual(start().payload.entries);
    expect(
      entryVersions(session.payload, "n1").map((v) => v.entry.type === "note" && v.entry.body),
    ).toEqual(["bad import", "v0"]);
  });

  it("restores a deleted entry whole, attachments included", () => {
    const attachment = {
      id: "a1",
      name: "codes.txt",
      size: 1,
      addedAt: "2026-01-01T00:00:00.000Z",
      data: "eA==",
    };
    let session = start();
    session.payload.entries[0] = { ...session.payload.entries[0], attachments: [attachment] };
    session = deleteEntry(session, "n1");
    expect(session.payload.entries).toEqual([]);
    const [deleted] = deletedVersions(session.payload);
    session = restoreVersion(session, deleted);
    expect(session.payload.entries[0]).toMatchObject({ id: "n1", attachments: [attachment] });
    expect(deletedVersions(session.payload)).toEqual([]);
  });

  it("forgets an entry's versions", () => {
    const session = forgetVersions(deleteEntry(start(), "n1"), "n1");
    expect(session.payload.versions).toBeUndefined();
  });

  it("round-trips versions through the envelope and loads vaults without them", async () => {
    const session = deleteEntry(start(), "n1");
    const payload = await decryptPayload(await encryptPayload(session.payload, "pw"), "pw");
    expect(payload.versions).toEqual(session.payload.versions);
    const old = await decryptPayload(await encryptPayload(start().payload, "pw"), "pw");
    expect(old.versions).toBeUndefined();
    const [saved] = session.payload.versions ?? [];
    const stale = { ...saved, savedAt: "2020-01-01T00:00:00.000Z" };
    const aged = await decryptPayload(
      await encryptPayload({ ...session.payload, versions: [stale] }, "pw"),
      "pw",
    );
    expect(aged.versions).toBeUndefined();
  });
});

describe("password history", () => {
  const base: VaultEntry = {
    id: "p1",
    type: "password",
    name: "mail",
    username: "me",
    password: "pw0",
    url: "",
    createdAt: "2026-01-01T00:00:00.000Z",
  };
  const fields = (password: string) => ({
    type: "password" as const,
    name: "mail",
    username: "me",
    password,
    url: "",
  });

  it("keeps the last 5 replaced passwords, newest first", () => {
    let session: VaultSession = {
      key: Buffer.alloc(32),
      kdf: { N: 16_384, r: 8, p: 1 },
      salt: "s",
      payload: { entries: [base] },
    };
    for (let i = 1; i <= 7; i++) session = updateEntry(session, "p1", fields(`pw${i}`));
    const entry = session.payload.entries[0];
    expect(entry.passwordHistory?.map((item) => item.password)).toEqual([
      "pw6",
      "pw5",
      "pw4",
      "pw3",
      "pw2",
    ]);
    expect(entry.passwordHistory?.[0].replacedAt).toBe(entry.passwordChangedAt);
    // An edit that keeps the password keeps the history as-is.
    const same = updateEntry(session, "p1", { ...fields("pw7"), username: "you" });
    expect(same.payload.entries[0].passwordHistory).toEqual(entry.passwordHistory);
  });

  it("drops history when the entry stops being a password", () => {
    const session: VaultSession = {
      key: Buffer.alloc(32),
      kdf: { N: 16_384, r: 8, p: 1 },
      salt: "s",
      payload: { entries: [base] },
    };
    const changed = updateEntry(session, "p1", fields("pw1"));
    const note = updateEntry(changed, "p1", { type: "note", name: "mail", body: "b" });
    expect(note.payload.entries[0].passwordHistory).toBeUndefined();
  });

  it("loads old vaults without history and keeps valid history items", () => {
    expect(normalizeEntry(base).passwordHistory).toBeUndefined();
    const raw = {
      ...base,
      passwordHistory: [{ password: "old", replacedAt: "2026-02-01T00:00:00.000Z" }, { bad: 1 }],
    };
    expect(normalizeEntry(raw).passwordHistory).toEqual([
      { password: "old", replacedAt: "2026-02-01T00:00:00.000Z" },
    ]);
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
      type: "password",
      name: "github",
      username: "octo-cat",
      password: "hunter2",
      url: "https://github.com",
    });
    await saveVault(withEntry);

    const file = getVaultPath();
    const info = await stat(file);
    expect(info.mode & 0o777).toBe(0o600);

    const raw = await readFile(file, "utf8");
    expect(raw).not.toContain("hunter2");
    expect(raw).not.toContain("octo-cat");

    const loaded = await loadVault("master-key");
    expect(loaded.payload.entries).toHaveLength(1);
    expect(loaded.payload.entries[0]).toMatchObject({
      type: "password",
      name: "github",
      username: "octo-cat",
      password: "hunter2",
      url: "https://github.com",
    });
  });

  it("keeps a generated password inside the envelope", async () => {
    const created = await createVault("master-key");
    const password = generatePassword(24, "alnum");
    const withEntry = addEntry(created, {
      type: "password",
      name: "generated",
      username: "ada",
      password,
      url: "",
    });
    await saveVault(withEntry);

    const raw = await readFile(getVaultPath(), "utf8");
    expect(raw).not.toContain(password);

    const loaded = await loadVault("master-key");
    expect(loaded.payload.entries[0]).toMatchObject({
      type: "password",
      name: "generated",
      password,
    });
  });

  it("saves and reloads api keys and notes", async () => {
    const created = await createVault("master-key");
    const withApi = addEntry(created, {
      type: "apiKey",
      name: "openai",
      key: "sk-live-secret",
      url: "https://api.openai.com",
    });
    const withNote = addEntry(withApi, {
      type: "note",
      name: "recovery",
      body: "line one\nline two",
    });
    await saveVault(withNote);

    const raw = await readFile(getVaultPath(), "utf8");
    expect(raw).not.toContain("sk-live-secret");
    expect(raw).not.toContain("line one");

    const loaded = await loadVault("master-key");
    expect(loaded.payload.entries).toHaveLength(2);
    expect(loaded.payload.entries[0]).toMatchObject({
      type: "apiKey",
      name: "openai",
      key: "sk-live-secret",
      url: "https://api.openai.com",
    });
    expect(loaded.payload.entries[1]).toMatchObject({
      type: "note",
      name: "recovery",
      body: "line one\nline two",
    });
  });

  it("fails to load with the wrong master password", async () => {
    await createVault("master-key");
    await expect(loadVault("nope")).rejects.toBeInstanceOf(InvalidMasterPasswordError);
  });

  it("re-seals under a new master password", async () => {
    const created = await createVault("old-master");
    const withEntry = addEntry(created, {
      type: "password",
      name: "github",
      username: "octo-cat",
      password: "hunter2",
      url: "https://github.com",
    });
    await saveVault(withEntry);
    const oldSalt = withEntry.salt;

    const changed = await changeMasterPassword(withEntry, "old-master", "new-master");
    expect(changed.key.equals(withEntry.key)).toBe(false);
    expect(changed.salt).not.toBe(oldSalt);
    expect(changed.payload.entries).toHaveLength(1);
    expect(changed.payload.entries[0]).toMatchObject({
      type: "password",
      name: "github",
      username: "octo-cat",
      password: "hunter2",
    });

    const raw = await readFile(getVaultPath(), "utf8");
    expect(raw).not.toContain("hunter2");
    expect(raw).not.toContain("octo-cat");
    expect(raw).not.toContain("old-master");
    expect(raw).not.toContain("new-master");

    await expect(loadVault("old-master")).rejects.toBeInstanceOf(InvalidMasterPasswordError);
    const loaded = await loadVault("new-master");
    expect(loaded.salt).toBe(changed.salt);
    expect(loaded.payload.entries).toHaveLength(1);
    expect(loaded.payload.entries[0]).toMatchObject({
      type: "password",
      name: "github",
      username: "octo-cat",
      password: "hunter2",
      url: "https://github.com",
    });
  });

  it("rejects change when the current password is wrong", async () => {
    const created = await createVault("master-key");
    await expect(changeMasterPassword(created, "wrong", "new-master")).rejects.toBeInstanceOf(
      InvalidMasterPasswordError,
    );
    const loaded = await loadVault("master-key");
    expect(loaded.payload.entries).toEqual([]);
  });

  it("rejects an empty new master password", async () => {
    const created = await createVault("master-key");
    await expect(changeMasterPassword(created, "master-key", "")).rejects.toThrow(
      "Master password cannot be empty",
    );
  });

  it("updates an entry and reloads the change", async () => {
    const created = await createVault("master-key");
    const withEntry = addEntry(created, {
      type: "password",
      name: "github",
      username: "octo-cat",
      password: "hunter2",
      url: "https://github.com",
    });
    const existing = withEntry.payload.entries[0];
    const updated = updateEntry(withEntry, existing.id, {
      type: "password",
      name: "gh",
      username: "mona",
      password: "letmein",
      url: "https://github.com/mona",
    });
    expect(updated.payload.entries[0]).toMatchObject({
      id: existing.id,
      createdAt: existing.createdAt,
      type: "password",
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
      type: "password",
      name: "gh",
      username: "mona",
      password: "letmein",
      url: "https://github.com/mona",
    });
  });

  it("stores tags normalized and drops them when an update clears them", async () => {
    const created = await createVault("master-key");
    const withEntry = addEntry(created, {
      type: "note",
      name: "n",
      body: "b",
      tags: [" Work ", "BANKING", "work"],
    });
    expect(withEntry.payload.entries[0]?.tags).toEqual(["work", "banking"]);
    await saveVault(withEntry);

    const loaded = await loadVault("master-key");
    expect(loaded.payload.entries[0]?.tags).toEqual(["work", "banking"]);
    const id = loaded.payload.entries[0]?.id ?? "";
    const pinned = setEntryPinned(loaded, id, true);
    const cleared = updateEntry(pinned, id, { type: "note", name: "n", body: "b" });
    expect(cleared.payload.entries[0]?.tags).toBeUndefined();
    expect(cleared.payload.entries[0]?.pinned).toBe(true);
  });

  it("rejects an unknown entry id", async () => {
    const created = await createVault("master-key");
    expect(() =>
      updateEntry(created, "missing", {
        type: "password",
        name: "x",
        username: "",
        password: "p",
        url: "",
      }),
    ).toThrow(EntryNotFoundError);
  });

  it("deletes an entry and reloads without it", async () => {
    const created = await createVault("master-key");
    const withFirst = addEntry(created, {
      type: "password",
      name: "github",
      username: "octo-cat",
      password: "hunter2",
      url: "https://github.com",
    });
    const withBoth = addEntry(withFirst, {
      type: "note",
      name: "recovery",
      body: "line one\nline two",
    });
    const keep = withBoth.payload.entries[1];
    const removed = deleteEntry(withBoth, withBoth.payload.entries[0].id);
    expect(removed.payload.entries).toHaveLength(1);
    expect(removed.payload.entries[0]).toMatchObject({
      id: keep.id,
      createdAt: keep.createdAt,
      type: "note",
      name: "recovery",
      body: "line one\nline two",
    });
    await saveVault(removed);

    const raw = await readFile(getVaultPath(), "utf8");
    expect(raw).not.toContain("github");
    expect(raw).not.toContain("hunter2");
    expect(raw).not.toContain("octo-cat");

    const loaded = await loadVault("master-key");
    expect(loaded.payload.entries).toHaveLength(1);
    expect(loaded.payload.entries[0]).toMatchObject({
      id: keep.id,
      createdAt: keep.createdAt,
      type: "note",
      name: "recovery",
      body: "line one\nline two",
    });
  });

  it("rejects deleting an unknown entry id", async () => {
    const created = await createVault("master-key");
    expect(() => deleteEntry(created, "missing")).toThrow(EntryNotFoundError);
  });

  it("pins and unpins an entry through saveVault", async () => {
    const created = await createVault("master-key");
    const withFirst = addEntry(created, {
      type: "password",
      name: "github",
      username: "octo-cat",
      password: "hunter2",
      url: "https://github.com",
    });
    const withBoth = addEntry(withFirst, {
      type: "note",
      name: "recovery",
      body: "line one\nline two",
    });
    const [login, note] = withBoth.payload.entries;
    const pinned = setEntryPinned(withBoth, note.id, true);
    expect(pinned.payload.entries[0]).toMatchObject({
      id: login.id,
      createdAt: login.createdAt,
      type: "password",
      name: "github",
    });
    expect(pinned.payload.entries[0]?.pinned).toBeUndefined();
    expect(pinned.payload.entries[1]).toMatchObject({
      id: note.id,
      createdAt: note.createdAt,
      type: "note",
      name: "recovery",
      pinned: true,
    });
    await saveVault(pinned);

    const raw = await readFile(getVaultPath(), "utf8");
    expect(raw).not.toContain("hunter2");
    expect(raw).not.toContain("octo-cat");
    expect(raw).not.toContain("line one");

    const loaded = await loadVault("master-key");
    expect(loaded.payload.entries[1]).toMatchObject({
      id: note.id,
      createdAt: note.createdAt,
      pinned: true,
    });

    const unpinned = setEntryPinned(loaded, note.id, false);
    expect(unpinned.payload.entries[1]?.pinned).toBeUndefined();
    await saveVault(unpinned);
    const reloaded = await loadVault("master-key");
    expect(reloaded.payload.entries[1]?.id).toBe(note.id);
    expect(reloaded.payload.entries[1]?.pinned).toBeUndefined();
  });

  it("keeps pin, id, and createdAt when editing fields", async () => {
    const created = await createVault("master-key");
    const withEntry = addEntry(created, {
      type: "password",
      name: "github",
      username: "octo-cat",
      password: "hunter2",
      url: "https://github.com",
    });
    const existing = withEntry.payload.entries[0];
    const pinned = setEntryPinned(withEntry, existing.id, true);
    const updated = updateEntry(pinned, existing.id, {
      type: "password",
      name: "gh",
      username: "mona",
      password: "letmein",
      url: "https://github.com/mona",
    });
    expect(updated.payload.entries[0]).toMatchObject({
      id: existing.id,
      createdAt: existing.createdAt,
      pinned: true,
      type: "password",
      name: "gh",
      username: "mona",
      password: "letmein",
    });
    await saveVault(updated);

    const loaded = await loadVault("master-key");
    expect(loaded.payload.entries[0]).toMatchObject({
      id: existing.id,
      createdAt: existing.createdAt,
      pinned: true,
      name: "gh",
      username: "mona",
    });
  });

  it("rejects pinning an unknown entry id", async () => {
    const created = await createVault("master-key");
    expect(() => setEntryPinned(created, "missing", true)).toThrow(EntryNotFoundError);
  });

  it("copies the encrypted vault and restores it elsewhere", async () => {
    const created = await createVault("master-key");
    const withEntry = addEntry(created, {
      type: "password",
      name: "github",
      username: "octo-cat",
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
    expect(copied).not.toContain("octo-cat");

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
        type: "password",
        name: "github",
        username: "octo-cat",
        password: "hunter2",
      });
    } finally {
      process.env.WARDRUNE_HOME = previousHome;
      await rm(restoredHome, { recursive: true, force: true });
    }
  });

  it("exports every entry type and Import reads the file back", async () => {
    let session = await createVault("master-key");
    session = addEntry(session, {
      type: "password",
      name: "github",
      username: "octo-cat",
      password: "hunter2",
      url: "https://github.com",
      tags: ["work"],
    });
    session = setEntryPinned(session, session.payload.entries[0].id, true);
    session = addEntry(session, {
      type: "apiKey",
      name: "ci",
      key: "sk-secret",
      url: "https://example.com",
    });
    session = addEntry(session, {
      type: "note",
      name: "recovery",
      body: "1234 5678",
    });
    session = addEntry(session, {
      type: "bookmark",
      name: "follows",
      site: "tiktok",
      links: ["@octo"],
    });
    await saveVault(session);

    const dest = path.join(home, "offsite", "vault-export.json");
    const written = await exportVault(session, "master-key", dest);
    expect(written).toBe(path.resolve(dest));

    const info = await stat(written);
    expect(info.mode & 0o777).toBe(0o600);

    const raw = await readFile(written, "utf8");
    const parsed = JSON.parse(raw) as { format: string; version: number };
    expect(parsed).toMatchObject({ format: "wardrune-export", version: 1 });
    expect(parseWardruneExport(raw)).toEqual(session.payload.entries);
    expect(session.payload.entries.map((entry) => entry.type)).toEqual([
      "password",
      "apiKey",
      "note",
      "bookmark",
    ]);
    expect(session.payload.entries[0].pinned).toBe(true);
    expect(session.payload.entries[0].createdAt).toBeTruthy();
  });

  it("rejects a plaintext export with the wrong master password and writes nothing", async () => {
    const session = addEntry(await createVault("master-key"), {
      type: "password",
      name: "github",
      username: "octo-cat",
      password: "hunter2",
      url: "https://github.com",
    });
    const dest = path.join(home, "leak.json");
    const attempt = exportVault(session, "wrong-password", dest);
    await expect(attempt).rejects.toBeInstanceOf(InvalidMasterPasswordError);
    await expect(attempt).rejects.toThrow("Invalid master password");
    const message = await attempt.catch((err: unknown) =>
      err instanceof Error ? err.message : "",
    );
    expect(message).not.toContain("hunter2");
    expect(message).not.toContain("octo-cat");
    expect(message).not.toContain("master-key");
    expect(message).not.toContain("wrong-password");
    await expect(readFile(dest, "utf8")).rejects.toThrow();
  });

  it("exports the agent log as JSON or CSV without any secret", async () => {
    let session = addEntry(await createVault("master-key"), {
      type: "apiKey",
      name: "github",
      key: "ghp_SECRETvalue1234567890",
      url: "https://api.github.com",
      tags: ["agent"],
    });
    const at = "2026-12-08T10:00:00.000Z";
    session = {
      ...session,
      payload: {
        ...session.payload,
        agentLog: [
          {
            at,
            name: "github",
            origin: "https://api.github.com",
            method: "GET",
            path: "/user",
            status: 200,
            via: "prompt",
          },
          {
            at,
            name: "=cmd",
            origin: "https://api.github.com",
            method: "POST",
            path: '/a,"b"',
            status: null,
            via: "denied",
          },
        ],
      },
    };
    const json = await exportAgentLog(session, path.join(home, "log.json"), { format: "json" });
    const csv = await exportAgentLog(session, path.join(home, "log.csv"), { format: "csv" });
    for (const file of [json, csv]) {
      expect((await stat(file)).mode & 0o777).toBe(0o600);
      expect(await readFile(file, "utf8")).not.toContain("ghp_SECRET");
    }
    expect(JSON.parse(await readFile(json, "utf8"))).toMatchObject({
      format: "wardrune-agent-log",
      version: 1,
      items: session.payload.agentLog,
    });
    expect((await readFile(csv, "utf8")).split("\r\n")).toEqual([
      "at,name,origin,method,path,status,via",
      `${at},github,https://api.github.com,GET,/user,200,prompt`,
      `${at},'=cmd,https://api.github.com,POST,"/a,""b""",,denied`,
      "",
    ]);
    await expect(exportAgentLog(session, json, { format: "json" })).rejects.toBeInstanceOf(
      ExportExistsError,
    );
    expect(agentLogText([], "csv")).toBe("at,name,origin,method,path,status,via\r\n");
  });

  it("does not overwrite an existing export without force", async () => {
    const session = await createVault("master-key");
    const dest = path.join(home, "vault-export.json");
    await writeFile(dest, "keep-me\n");

    await expect(exportVault(session, "master-key", dest)).rejects.toBeInstanceOf(
      ExportExistsError,
    );
    expect(await readFile(dest, "utf8")).toBe("keep-me\n");

    const written = await exportVault(session, "master-key", dest, { force: true });
    expect(parseWardruneExport(await readFile(written, "utf8"))).toEqual([]);
    expect((await stat(written)).mode & 0o777).toBe(0o600);
  });

  it("refuses to replace the vault file with a plaintext export", async () => {
    const session = await createVault("master-key");
    await expect(exportVault(session, "master-key", getVaultPath())).rejects.toBeInstanceOf(
      ExportTargetError,
    );
    const loaded = await loadVault("master-key");
    expect(loaded.payload.entries).toEqual([]);
  });

  it("does not include export contents when an export file cannot be read back", () => {
    const raw = `{"format":"nope","password":"hunter2","username":"octo-cat"}`;
    let message = "";
    expect(() => {
      try {
        parseWardruneExport(raw);
      } catch (err) {
        message = err instanceof Error ? err.message : "";
        throw err;
      }
    }).toThrow(ExportReadError);
    expect(message).toBe("Export file is unreadable");
    expect(message).not.toContain("hunter2");
    expect(message).not.toContain("octo-cat");
  });

  it("errors when backing up a missing vault", async () => {
    await expect(backupVault(path.join(home, "nope.json"))).rejects.toBeInstanceOf(
      VaultMissingError,
    );
  });

  it("expands ~ in backup and restore paths", async () => {
    await createVault("tilde-key");
    const homedir = vi.spyOn(os, "homedir").mockReturnValue(home);
    try {
      const written = await backupVault("~/backups/vault.json");
      expect(written).toBe(path.join(home, "backups", "vault.json"));
      await rm(getVaultPath());
      await restoreVault("~/backups/vault.json");
      const loaded = await loadVault("tilde-key");
      expect(loaded.payload.entries).toEqual([]);
    } finally {
      homedir.mockRestore();
    }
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
      await expect(loadVault("keep-me")).rejects.toBeInstanceOf(InvalidMasterPasswordError);
      const overwritten = await loadVault("other-key");
      expect(overwritten.payload.entries).toEqual([]);
    } finally {
      await rm(otherHome, { recursive: true, force: true });
    }
  });

  it("reports a missing vault file as VaultMissingError", async () => {
    await expect(loadVault("anything")).rejects.toBeInstanceOf(VaultMissingError);
  });

  it.skipIf(process.getuid?.() === 0)(
    "reports an unreadable vault file as VaultAccessError",
    async () => {
      await createVault("master-key");
      await chmod(getVaultPath(), 0o000);
      try {
        await expect(loadVault("master-key")).rejects.toBeInstanceOf(VaultAccessError);
      } finally {
        await chmod(getVaultPath(), 0o600);
      }
    },
  );

  it("reports the path of a missing restore source", async () => {
    const missing = path.join(home, "missing.json");
    await expect(restoreVault(missing)).rejects.toThrow(new BackupNotFoundError(missing));
  });

  it("reports a directory used as a restore source as a backup read error", async () => {
    await expect(restoreVault(home)).rejects.toThrow(new BackupReadError());
  });
});

describe("decrypt error mapping", () => {
  it("treats authenticated but unparseable plaintext as corrupt, not a wrong password", async () => {
    const salt = crypto.randomBytes(16);
    const iv = crypto.randomBytes(12);
    const key = crypto.scryptSync("right", salt, 32, {
      N: 32_768,
      r: 8,
      p: 1,
      maxmem: 128 * 1024 * 1024,
    });
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    const data = Buffer.concat([cipher.update("not json", "utf8"), cipher.final()]);
    const envelope = {
      version: 1 as const,
      kdf: "scrypt" as const,
      salt: salt.toString("base64"),
      iv: iv.toString("base64"),
      authTag: cipher.getAuthTag().toString("base64"),
      data: data.toString("base64"),
    };
    await expect(decryptPayload(envelope, "right")).rejects.toBeInstanceOf(VaultCorruptError);
    await expect(decryptPayload(envelope, "wrong")).rejects.toBeInstanceOf(
      InvalidMasterPasswordError,
    );
  });
});

describe("atomic vault writes", () => {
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

  it("leaves only vault.json behind, mode 0600", async () => {
    const created = await createVault("master-key");
    await saveVault(addEntry(created, { type: "note", name: "n", body: "b" }));
    expect(await readdir(home)).toEqual(["vault.json"]);
    expect((await stat(getVaultPath())).mode & 0o777).toBe(0o600);
  });

  it("keeps the old vault and cleans up when a write cannot complete", async () => {
    const created = await createVault("master-key");
    const before = await readFile(getVaultPath(), "utf8");

    fsControl.failRename = true;
    try {
      await expect(
        saveVault(addEntry(created, { type: "note", name: "n", body: "b" })),
      ).rejects.toThrow("simulated crash");
    } finally {
      fsControl.failRename = false;
    }

    expect(await readFile(getVaultPath(), "utf8")).toBe(before);
    expect(await readdir(home)).toEqual(["vault.json"]);
    await expect(loadVault("master-key")).resolves.toBeDefined();
  });
});

describe("terminal control characters in entry text", () => {
  const link = "\u001b]8;;https://evil.example\u0007bank\u001b]8;;\u0007";
  const session: VaultSession = {
    key: Buffer.alloc(32),
    kdf: { N: 16_384, r: 8, p: 1 },
    salt: "s",
    payload: { entries: [] },
  };

  it("plainText keeps tab and newline and replaces the rest", () => {
    expect(plainText("a\tb\nc")).toBe("a\tb\nc");
    expect(plainText("a\bc\u0007d\u009be")).toBe("a\uFFFDc\uFFFDd\uFFFDe");
    expect(plainText("one\r\ntwo\rthree")).toBe("one\ntwo\nthree");
  });

  it("cleans loaded and imported entries but keeps secrets exact", () => {
    const entry = normalizeEntry({
      type: "password",
      id: "1",
      name: link,
      username: "me\broot",
      password: "p\u001bw",
      notes: "line1\nline2\u0007",
      url: "",
      createdAt: "",
      tags: ["t\u001b[2J"],
      attachments: [{ id: "a", name: "x\u001b]0;t\u0007.txt", data: "", size: 0 }],
    });
    const text = JSON.stringify({ ...entry, password: "" });
    expect(text).not.toMatch(/[^\P{Cc}\t\n]/u);
    expect(entry.type === "password" && entry.password).toBe("p\u001bw");
    expect(entry.type === "password" && entry.notes).toBe("line1\nline2\uFFFD");
  });

  it("cleans fields on add and edit", () => {
    const added = addEntry(session, { type: "bookmark", name: link, site: "other", links: [link] });
    const id = added.payload.entries[0].id;
    const edited = updateEntry(added, id, { type: "note", name: "n\b", body: "b\u001b" });
    expect(JSON.stringify(added.payload.entries)).not.toContain("\\u001b");
    expect(edited.payload.entries[0]).toMatchObject({ name: "n\uFFFD", body: "b\uFFFD" });
  });
});

describe("vault format v2", () => {
  let home: string;
  let previousHome: string | undefined;

  beforeEach(async () => {
    previousHome = process.env.WARDRUNE_HOME;
    home = await mkdtemp(path.join(os.tmpdir(), "wardrune-"));
    process.env.WARDRUNE_HOME = home;
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    if (previousHome === undefined) {
      delete process.env.WARDRUNE_HOME;
    } else {
      process.env.WARDRUNE_HOME = previousHome;
    }
    await rm(home, { recursive: true, force: true });
  });

  /** A v1 file as older releases wrote it: N=2^15, no params, no AAD. */
  function v1Envelope(password: string, payload: unknown) {
    const salt = crypto.randomBytes(16);
    const iv = crypto.randomBytes(12);
    const key = crypto.scryptSync(password, salt, 32, {
      N: 32_768,
      r: 8,
      p: 1,
      maxmem: 128 * 1024 * 1024,
    });
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    const data = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]);
    return {
      version: 1 as const,
      kdf: "scrypt" as const,
      salt: salt.toString("base64"),
      iv: iv.toString("base64"),
      authTag: cipher.getAuthTag().toString("base64"),
      data: data.toString("base64"),
    };
  }

  const entry = {
    id: "1",
    type: "note" as const,
    name: "n",
    body: "b",
    createdAt: "2026-01-01T00:00:00.000Z",
  };

  it("opens a v1 vault and upgrades it to v2 with N=2^17 on unlock", async () => {
    vi.stubEnv("WARDRUNE_TEST_SCRYPT_N", "");
    const v1 = v1Envelope("pw", { entries: [entry] });
    await writeFile(getVaultPath(), JSON.stringify(v1));

    const vault = new VaultController();
    await vault.unlock("pw");
    expect(vault.getSession()?.payload.entries).toEqual([entry]);

    const upgraded = JSON.parse(await readFile(getVaultPath(), "utf8"));
    expect(upgraded).toMatchObject({ version: 2, N: 131_072, r: 8, p: 1, salt: v1.salt });

    // Later saves keep v2, and the file still opens with the same password.
    vi.unstubAllEnvs(); // back to the fast test N; one 2^17 derive is enough
    await vault.add({ type: "note", name: "m", body: "c" });
    expect(JSON.parse(await readFile(getVaultPath(), "utf8")).version).toBe(2);
    expect((await loadVault("pw")).payload.entries).toHaveLength(2);
    vault.lock();
  });

  it("re-seals a v1 inner envelope as v2 when it is opened", async () => {
    const outer = await encryptPayload(
      { entries: [], secret: v1Envelope("inner", { entries: [entry] }) },
      "pw",
    );
    await writeFile(getVaultPath(), JSON.stringify(outer));
    const vault = new VaultController();
    await vault.unlock("pw");
    await vault.openSecret("inner");
    expect(vault.getSecret()?.entries).toEqual([entry]);
    const saved = JSON.parse(await readFile(getVaultPath(), "utf8"));
    expect(saved.version).toBe(2);
    expect((await loadVault("pw")).payload.secret?.version).toBe(2);
    vault.lock();
  });

  it("round-trips a v2 vault", async () => {
    const envelope = await encryptPayload({ entries: [entry] }, "pw");
    expect(envelope).toMatchObject({ version: 2, r: 8, p: 1 });
    expect(await decryptPayload(envelope, "pw")).toEqual({ entries: [entry] });
  });

  it("fails to open when N or the salt is tampered with", async () => {
    const envelope = await encryptPayload({ entries: [] }, "pw");
    if (envelope.version !== 2) throw new Error("expected v2");
    await expect(decryptPayload({ ...envelope, N: envelope.N * 2 }, "pw")).rejects.toBeInstanceOf(
      InvalidMasterPasswordError,
    );
    const salt = Buffer.from(envelope.salt, "base64");
    salt[0] ^= 1;
    await expect(
      decryptPayload({ ...envelope, salt: salt.toString("base64") }, "pw"),
    ).rejects.toBeInstanceOf(InvalidMasterPasswordError);
  });

  it("rejects absurd scrypt params as corrupt before deriving a key", async () => {
    const envelope = await encryptPayload({ entries: [] }, "pw");
    const scrypt = vi.spyOn(crypto, "scrypt");
    for (const bad of [
      { N: 2 ** 30 },
      { N: 2 ** 20, r: 16 },
      { N: 100_000 },
      { r: 1000 },
      { p: 0 },
      { N: "16384" },
    ]) {
      await writeFile(getVaultPath(), JSON.stringify({ ...envelope, ...bad }));
      await expect(loadVault("pw")).rejects.toBeInstanceOf(VaultCorruptError);
    }
    expect(scrypt).not.toHaveBeenCalled();
    scrypt.mockRestore();
  });
});

describe("second unlock factor", () => {
  let home: string;
  let keyfile: string;
  let previousHome: string | undefined;

  beforeEach(async () => {
    previousHome = process.env.WARDRUNE_HOME;
    home = await mkdtemp(path.join(os.tmpdir(), "wardrune-factor-"));
    process.env.WARDRUNE_HOME = home;
    keyfile = path.join(home, "usb.key");
    await writeFile(keyfile, crypto.randomBytes(64));
    vi.mocked(challengeResponse).mockClear();
  });

  afterEach(async () => {
    if (previousHome === undefined) delete process.env.WARDRUNE_HOME;
    else process.env.WARDRUNE_HOME = previousHome;
    await rm(home, { recursive: true, force: true });
  });

  const envelope = async () => JSON.parse(await readFile(getVaultPath(), "utf8"));

  it("keeps password-only vaults on v2 and ignores a keyfile they don't need", async () => {
    await createVault("master");
    expect((await envelope()).version).toBe(2);
    expect(vaultFactors()).toEqual([]);
    const loaded = await loadVault("master", { keyfile });
    expect(loaded.factor).toBeUndefined();
  });

  it("adds a keyfile (v3), needs it to unlock, and drops it back to v2", async () => {
    const created = await createVault("master");
    const withKey = await changeMasterPassword(created, "master", "master", { keyfile });
    const sealed = await envelope();
    expect(sealed).toMatchObject({ version: 3, factors: ["keyfile"] });
    expect(vaultFactors()).toEqual(["keyfile"]);

    await expect(loadVault("master")).rejects.toBeInstanceOf(KeyfileReadError);
    const other = path.join(home, "other.key");
    await writeFile(other, "not the key");
    await expect(loadVault("master", { keyfile: other })).rejects.toBeInstanceOf(
      InvalidMasterPasswordError,
    );
    await expect(
      loadVault("master", { keyfile: path.join(home, "missing.key") }),
    ).rejects.toBeInstanceOf(KeyfileReadError);

    // Saves keep the factor; password re-checks work without the keyfile.
    await saveVault(addEntry(withKey, { type: "note", name: "n", body: "b" }));
    expect((await envelope()).version).toBe(3);
    const loaded = await loadVault("master", { keyfile });
    expect(loaded.payload.entries).toHaveLength(1);
    await expect(changeMasterPassword(loaded, "wrong", "x")).rejects.toBeInstanceOf(
      InvalidMasterPasswordError,
    );

    await changeMasterPassword(loaded, "master", "master");
    expect((await envelope()).version).toBe(2);
    expect((await loadVault("master")).payload.entries).toHaveLength(1);
  });

  it("mixes in a YubiKey response for the salt, touched only on unlock and change", async () => {
    const created = await createVault("master");
    const both = await changeMasterPassword(created, "master", "master", {
      keyfile,
      yubikey: true,
    });
    expect(await envelope()).toMatchObject({ version: 3, factors: ["keyfile", "yubikey"] });
    expect(challengeResponse).toHaveBeenCalledWith(Buffer.from(both.salt, "base64"));

    await saveVault(addEntry(both, { type: "note", name: "n", body: "b" }));
    expect(challengeResponse).toHaveBeenCalledTimes(1);

    const loaded = await loadVault("master", { keyfile });
    expect(loaded.factor?.names).toEqual(["keyfile", "yubikey"]);
    expect(challengeResponse).toHaveBeenCalledTimes(2);

    vi.mocked(challengeResponse).mockResolvedValueOnce(Buffer.alloc(20));
    await expect(loadVault("master", { keyfile })).rejects.toBeInstanceOf(
      InvalidMasterPasswordError,
    );
  });

  it("fails authentication when the factor list is edited, and rejects odd lists", async () => {
    const created = await createVault("master");
    await changeMasterPassword(created, "master", "master", { keyfile, yubikey: true });
    const sealed = await envelope();

    await writeFile(getVaultPath(), JSON.stringify({ ...sealed, factors: ["keyfile"] }));
    await expect(loadVault("master", { keyfile })).rejects.toBeInstanceOf(
      InvalidMasterPasswordError,
    );
    for (const factors of [[], ["yubikey", "keyfile"], ["keyfile", "keyfile"], ["sms"]]) {
      await writeFile(getVaultPath(), JSON.stringify({ ...sealed, factors }));
      await expect(loadVault("master", { keyfile })).rejects.toBeInstanceOf(VaultCorruptError);
    }
  });
});
