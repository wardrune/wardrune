import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ContactExistsError,
  PublicKeyFormatError,
  ShareExpiredError,
  ShareRecipientError,
  ShareSenderUnknownError,
  ShareTamperedError,
  fingerprint,
  newIdentity,
  openShare,
  parsePublicKey,
  publicKeyText,
  publicKeys,
  sealShare,
} from "./share.js";
import type { VaultEntry } from "./types.js";
import { ExportTargetError, loadVault } from "./vault.js";
import { VaultController } from "./vaultController.js";

const entry: VaultEntry = {
  type: "password",
  id: "e1",
  createdAt: "2026-01-01T00:00:00.000Z",
  name: "wifi",
  username: "home",
  password: "s3cret",
  url: "",
  tags: ["family"],
  pinned: true,
  passwordHistory: [{ password: "old", replacedAt: "2026-02-01T00:00:00.000Z" }],
};

const alice = newIdentity();
const bob = newIdentity();
const aliceContact = { name: "alice", ...publicKeys(alice) };

describe("share bundles", () => {
  it("opens for the recipient from a known sender, fields only", () => {
    const wrs = sealShare(alice, publicKeys(bob), [entry]);
    const { from, entries } = openShare(wrs, bob, [aliceContact]);
    expect(from.name).toBe("alice");
    expect(entries).toEqual([
      {
        type: "password",
        name: "wifi",
        username: "home",
        password: "s3cret",
        url: "",
        tags: ["family"],
      },
    ]);
    expect(wrs).not.toContain("s3cret");
  });

  it("refuses the wrong recipient, an unknown sender, tampering and expiry", () => {
    const wrs = sealShare(alice, publicKeys(bob), [entry]);
    expect(() => openShare(wrs, alice, [aliceContact])).toThrow(ShareRecipientError);
    expect(() => openShare(wrs, undefined, [aliceContact])).toThrow(ShareRecipientError);
    expect(() => openShare(wrs, bob, [])).toThrow(ShareSenderUnknownError);

    const bundle = JSON.parse(wrs);
    const flip = (field: string) => {
      const bytes = Buffer.from(bundle[field], "base64url");
      bytes[0] ^= 1;
      return JSON.stringify({ ...bundle, [field]: bytes.toString("base64url") });
    };
    for (const field of ["data", "iv", "tag", "sig", "epk"]) {
      expect(() => openShare(flip(field), bob, [aliceContact])).toThrow(ShareTamperedError);
    }
    const extended = JSON.stringify({ ...bundle, expiresAt: "2999-01-01T00:00:00.000Z" });
    expect(() => openShare(extended, bob, [aliceContact])).toThrow(ShareTamperedError);

    // Bob also trusts Mallory; relabelling Alice's bundle as Mallory's breaks the signature.
    const mallory = { name: "mallory", ...publicKeys(newIdentity()) };
    const relabelled = JSON.stringify({
      ...bundle,
      from: { x25519: mallory.x25519, ed25519: mallory.ed25519 },
    });
    expect(() => openShare(relabelled, bob, [aliceContact, mallory])).toThrow(ShareTamperedError);

    const expiring = sealShare(alice, publicKeys(bob), [entry], new Date("2026-06-01"));
    expect(openShare(expiring, bob, [aliceContact], new Date("2026-05-31")).entries).toHaveLength(
      1,
    );
    expect(() => openShare(expiring, bob, [aliceContact], new Date("2026-06-02"))).toThrow(
      ShareExpiredError,
    );
  });

  it("round-trips public key text and rejects junk", () => {
    const keys = publicKeys(alice);
    expect(parsePublicKey(publicKeyText(keys))).toEqual(keys);
    expect(fingerprint(keys)).toMatch(/^[0-9a-f]{4}( [0-9a-f]{4}){4}$/);
    expect(() => parsePublicKey("wrk1.abc.def")).toThrow(PublicKeyFormatError);
  });
});

describe("sharing between two vaults", () => {
  const homes: string[] = [];
  const previous = process.env.WARDRUNE_HOME;
  afterEach(async () => {
    process.env.WARDRUNE_HOME = previous;
    for (const home of homes.splice(0)) await rm(home, { recursive: true, force: true });
  });

  it("seals on one vault and imports into another that trusts the sender", async () => {
    const homeA = await mkdtemp(path.join(os.tmpdir(), "wardrune-a-"));
    const homeB = await mkdtemp(path.join(os.tmpdir(), "wardrune-b-"));
    homes.push(homeA, homeB);
    const a = new VaultController();
    const b = new VaultController();

    process.env.WARDRUNE_HOME = homeA;
    await a.create("alpha");
    await a.add({ type: "note", name: "door", body: "1234", tags: ["family"] });
    const keyA = await a.shareKey();
    expect(await a.shareKey()).toEqual(keyA); // made once, then kept

    process.env.WARDRUNE_HOME = homeB;
    await b.create("bravo");
    const keyB = await b.shareKey();
    expect(await b.trust("alice", keyA.key)).toBe(keyA.fingerprint);
    await expect(b.trust("alice", keyA.key)).rejects.toThrow(ContactExistsError);

    process.env.WARDRUNE_HOME = homeA;
    await a.trust("bob", keyB.key);
    const dest = path.join(homeA, "door.wrs");
    expect((await a.share({ tag: "family", to: "bob", dest })).count).toBe(1);
    await expect(
      a.share({ tag: "family", to: "bob", dest: path.join(homeA, "vault.json"), force: true }),
    ).rejects.toThrow(ExportTargetError);

    process.env.WARDRUNE_HOME = homeB;
    const preview = await b.previewImport(dest);
    expect(preview.from).toBe(`alice (${keyA.fingerprint})`);
    await b.importEntries(preview);
    const reloaded = await loadVault("bravo");
    expect(reloaded.payload.entries.map((e) => e.name)).toEqual(["door"]);
    expect(reloaded.payload.identity).toEqual(b.getSession()?.payload.identity);
    expect(reloaded.payload.contacts?.map((c) => c.name)).toEqual(["alice"]);

    const bad = JSON.parse(await readFile(dest, "utf8"));
    bad.data =
      `A${bad.data.slice(1)}` === bad.data ? `B${bad.data.slice(1)}` : `A${bad.data.slice(1)}`;
    const tampered = path.join(homeB, "bad.wrs");
    await writeFile(tampered, JSON.stringify(bad));
    await expect(b.previewImport(tampered)).rejects.toThrow(ShareTamperedError);

    process.env.WARDRUNE_HOME = homeA;
    await expect(a.previewImport(dest)).rejects.toThrow(ShareRecipientError);
  });
});
