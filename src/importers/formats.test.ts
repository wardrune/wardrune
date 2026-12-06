import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  ImportFormatError,
  importSummary,
  parseImport,
  previewImport,
  readImport,
} from "./import.js";

const fixture = (name: string) =>
  readImport(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)));
const TOTP_URI = "otpauth://totp/Example:alice?secret=JBSWY3DPEHPK3PXP";

describe("password manager and browser exports", () => {
  it("Bitwarden JSON: logins, notes, folders, favorites, extra URIs and custom fields", async () => {
    const parsed = await fixture("bitwarden.json");
    expect(parsed.items).toEqual([
      {
        row: 1,
        pinned: true,
        fields: {
          type: "password",
          name: "Example Mail",
          username: "alice",
          password: "fake-pass-1",
          url: "https://mail.example.test",
          notes: "fake account\nURL: https://example.test\nPIN: 1234",
          totp: "JBSWY3DPEHPK3PXP",
          tags: ["work"],
        },
      },
      { row: 2, fields: { type: "note", name: "Wifi", body: "fake note" } },
    ]);
    expect(parsed.skipped).toEqual([{ row: 3, reason: "Unsupported item type" }]);
  });

  it("Bitwarden JSON: rejects encrypted exports", () => {
    expect(() => parseImport('{"encrypted":true,"items":[]}')).toThrow(/Encrypted exports/);
  });

  it("Bitwarden CSV", async () => {
    const parsed = await fixture("bitwarden.csv");
    expect(parsed.items).toEqual([
      {
        row: 2,
        pinned: true,
        fields: {
          type: "password",
          name: "Example Mail",
          username: "alice",
          password: "fake-pass-1",
          url: "https://mail.example.test",
          notes: "fake account\nPIN: 1234\nURL: https://example.test",
          totp: "JBSWY3DPEHPK3PXP",
          tags: ["work"],
        },
      },
      { row: 3, fields: { type: "note", name: "Wifi", body: "fake note" } },
    ]);
    expect(parsed.skipped).toEqual([{ row: 4, reason: "Unsupported item type" }]);
  });

  it("1Password CSV", async () => {
    const parsed = await fixture("1password.csv");
    expect(parsed.items).toEqual([
      {
        row: 2,
        pinned: true,
        fields: {
          type: "password",
          name: "Example Mail",
          username: "alice",
          password: "fake-pass-1",
          url: "https://mail.example.test",
          notes: "fake account",
          totp: `${TOTP_URI}&issuer=Example`,
          tags: ["work", "mail"],
        },
      },
    ]);
    expect(parsed.skipped).toEqual([{ row: 3, reason: "No password or notes" }]);
  });

  it("1Password 1PUX", async () => {
    const parsed = await fixture("1password.1pux");
    expect(parsed.items).toEqual([
      {
        row: 1,
        pinned: true,
        fields: {
          type: "password",
          name: "Example Mail",
          username: "alice",
          password: "fake-pass-1",
          url: "https://mail.example.test",
          notes: "fake account\nPIN: 1234",
          totp: "JBSWY3DPEHPK3PXP",
          tags: ["private", "work"],
        },
      },
      { row: 2, fields: { type: "note", name: "Wifi", body: "fake note", tags: ["private"] } },
    ]);
    expect(parsed.skipped).toEqual([{ row: 3, reason: "Unsupported item type" }]);
  });

  it("KeePassXC CSV: groups become tags, recycle bin is skipped", async () => {
    const parsed = await fixture("keepassxc.csv");
    expect(parsed.items).toEqual([
      {
        row: 2,
        fields: {
          type: "password",
          name: "Example Mail",
          username: "alice",
          password: "fake-pass-1",
          url: "https://mail.example.test",
          notes: "fake account",
          totp: TOTP_URI,
          tags: ["work"],
        },
      },
    ]);
    expect(parsed.skipped).toEqual([{ row: 3, reason: "In recycle bin" }]);
  });

  it("KeePass 2 XML: entities, CDATA, custom strings; history and recycle bin ignored", async () => {
    const parsed = await fixture("keepass.xml");
    expect(parsed.items).toEqual([
      {
        row: 1,
        fields: {
          type: "password",
          name: "Example & Mail",
          username: "alice",
          password: "fake<pass>1",
          url: "https://mail.example.test",
          notes: "fake <account>\nPIN: 1234",
          totp: TOTP_URI,
          tags: ["work", "mail"],
        },
      },
    ]);
    expect(parsed.skipped).toEqual([{ row: 2, reason: "In recycle bin" }]);
  });

  it("KeePass XML: rejects malformed XML", () => {
    expect(() => parseImport("<KeePassFile><Root></KeePassFile>")).toThrow(ImportFormatError);
    expect(() => parseImport("<other/>")).toThrow(ImportFormatError);
  });

  it("Chrome / Edge CSV", async () => {
    const parsed = await fixture("chrome.csv");
    expect(parsed.items.map((item) => item.fields)).toEqual([
      {
        type: "password",
        name: "mail.example.test",
        username: "alice",
        password: "fake-pass-1",
        url: "https://mail.example.test/",
        notes: "fake account",
      },
      {
        type: "password",
        name: "example.test",
        username: "bob",
        password: "fake-pass-2",
        url: "https://example.test/",
      },
    ]);
  });

  it("Firefox CSV: names come from the URL host", async () => {
    const parsed = await fixture("firefox.csv");
    expect(parsed.items.map((item) => item.fields)).toEqual([
      {
        type: "password",
        name: "mail.example.test",
        username: "alice",
        password: "fake-pass-1",
        url: "https://mail.example.test",
      },
    ]);
  });

  it("Safari CSV", async () => {
    const parsed = await fixture("safari.csv");
    expect(parsed.items.map((item) => item.fields)).toEqual([
      {
        type: "password",
        name: "mail.example.test (alice)",
        username: "alice",
        password: "fake-pass-1",
        url: "https://mail.example.test/",
        notes: "fake account",
        totp: TOTP_URI,
      },
    ]);
  });

  it("keeps an unreadable TOTP seed in notes and never puts source values in the summary", () => {
    const parsed = parseImport(
      "name,url,username,password,totp\nSite,,u,SOURCE_SECRET,not-a-seed!\n",
    );
    expect(parsed.items[0].fields).toMatchObject({ notes: "TOTP: not-a-seed!" });
    expect(parsed.items[0].fields).not.toHaveProperty("totp");
    expect(importSummary(previewImport(parsed, [])).join("\n")).not.toContain("SOURCE_SECRET");
  });

  it("1PUX: rejects a truncated zip", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "wardrune-1pux-"));
    try {
      const src = path.join(dir, "broken.1pux");
      await writeFile(src, Buffer.from("PK\u0003\u0004 truncated"));
      await expect(readImport(src)).rejects.toBeInstanceOf(ImportFormatError);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
