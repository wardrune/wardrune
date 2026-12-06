import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ImportFormatError,
  importSummary,
  parseImport,
  previewImport,
  readImport,
} from "./import.js";
import type { VaultEntry } from "../types.js";

const header = "name,username,password,url,notes\r\n";
const exported = (entries: unknown[]) =>
  JSON.stringify({ format: "wardrune-export", version: 1, entries });

describe("import parsing and preview", () => {
  it.each(["csv", "json"])(
    "rejects invalid UTF-8 in %s secrets without exposing source values",
    async (format) => {
      const dir = await mkdtemp(path.join(os.tmpdir(), "wardrune-import-"));
      const src = path.join(dir, `source.${format}`);
      const raw =
        format === "csv"
          ? `${header}Login,user,SOURCE_SECRET,,notes`
          : exported([
              {
                type: "password",
                name: "Login",
                username: "user",
                password: "SOURCE_SECRET",
                url: "",
              },
            ]);
      const [prefix, suffix] = raw.split("SOURCE_SECRET");
      try {
        await writeFile(
          src,
          Buffer.concat([
            Buffer.from(`${prefix}SOURCE_SECRET`),
            Buffer.from([0xe9]),
            Buffer.from(suffix),
          ]),
        );
        await expect(readImport(src)).rejects.toBeInstanceOf(ImportFormatError);
        await expect(readImport(src)).rejects.not.toThrow("SOURCE_SECRET");
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  );

  it("preserves valid Unicode secrets including a literal replacement character", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "wardrune-import-"));
    const src = path.join(dir, "source.csv");
    const password = "päss🔐漢字\ufffd";
    try {
      await writeFile(src, `\uFEFF${header}Login,user,${password},,notes`, "utf8");
      expect((await readImport(src)).items[0].fields).toMatchObject({ password });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("reads BOM, reordered columns, escaped quotes, commas, multiline fields, and preserves secrets exactly", () => {
    const parsed = parseImport(
      '\uFEFFnotes,password,name,url,username\r\n"first, line\r\nsecond ""line""", secret ,Login,https://example.test, user \r\n',
    );
    expect(parsed.items).toEqual([
      {
        row: 2,
        fields: {
          type: "password",
          name: "Login",
          username: " user ",
          password: " secret ",
          url: "https://example.test",
          notes: 'first, line\r\nsecond "line"',
        },
      },
    ]);
    expect(parsed.skipped).toEqual([]);
  });

  it("classifies notes and passwords and reports unusable rows by record number", () => {
    const parsed = parseImport(
      `${header}Login,u,p,url,n\r\nNote,,,,body\r\nEmpty,u,,url,\r\n,u,p,,\r\nbad,row\r\n`,
    );
    expect(parsed.items.map((item) => item.fields.type)).toEqual(["password", "note"]);
    expect(parsed.skipped).toEqual([
      { row: 4, reason: "No password or notes" },
      { row: 5, reason: "Missing name" },
      { row: 6, reason: "Wrong number of columns" },
    ]);
  });

  it.each([
    "name,password\nx,p",
    `${header}x,u,"unclosed`,
    `${header}x,u,"p"oops,,`,
    `${header}x,u,p"oops,,`,
    "name,name,password,url,notes\nx,u,p,,",
    '{"password":"SOURCE_SECRET"}',
    exported([]).replace('"version":1', '"version":2'),
  ])("rejects malformed files without source text: %s", (raw) => {
    expect(() => parseImport(raw)).toThrow(ImportFormatError);
    try {
      parseImport(raw);
    } catch (err) {
      expect(String(err)).not.toContain("SOURCE_SECRET");
    }
  });

  it("handles all exported types and skips invalid JSON entries individually", () => {
    const parsed = parseImport(
      exported([
        {
          type: "password",
          name: "Login",
          username: "u",
          password: "p",
          url: "",
          notes: "n",
          totp: "JBSWY3DP",
          tags: ["work"],
          pinned: true,
        },
        { type: "apiKey", name: "API", key: "k", url: "" },
        { type: "note", name: "Note", body: "n" },
        { type: "bookmark", name: "Link", site: "other", links: ["https://example.test"] },
        null,
        { type: "password", name: "Invalid", password: 42 },
        { type: "password", name: "Bad TOTP", username: "", password: "p", url: "", totp: "nope!" },
      ]),
    );
    expect(parsed.items.map((item) => item.fields.type)).toEqual([
      "password",
      "apiKey",
      "note",
      "bookmark",
    ]);
    expect(parsed.items[0]).toMatchObject({
      pinned: true,
      fields: { notes: "n", totp: "JBSWY3DP", tags: ["work"] },
    });
    expect(parsed.skipped.map((item) => item.row)).toEqual([5, 6, 7]);
  });

  it("flags existing and within-file duplicates while emitting only safe summary text", () => {
    const parsed = parseImport(
      `${header}SOURCE_NAME,SOURCE_USER,SOURCE_SECRET,,\r\nSOURCE_NAME,SOURCE_USER,other,,\r\nSOURCE_NAME,different,p,,`,
    );
    const existing = [{ ...parsed.items[0].fields, id: "old", createdAt: "date" }] as VaultEntry[];
    const preview = previewImport(parsed, existing);
    expect(preview.duplicates).toEqual([2, 3]);
    expect(preview.counts.password).toBe(3);
    expect(preview.total).toBe(3);
    expect(importSummary(preview).join("\n")).not.toMatch(/SOURCE_/);
  });
});
