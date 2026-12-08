import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { scanForLeaks } from "./leakScan.js";
import type { VaultEntry } from "./types.js";

const SECRET = "Xq7!vR2#mL9$wT4&";
const KEY = "sk-live-0123456789abcdef";
const QUOTED = 'pa"ss\\word9';

const entries: VaultEntry[] = [
  {
    type: "password",
    id: "p",
    name: "github",
    username: "me",
    password: SECRET,
    url: "",
    createdAt: "2026-01-01T00:00:00Z",
    passwordHistory: [{ password: "old-password-1", replacedAt: "2026-01-01T00:00:00Z" }],
  },
  { type: "apiKey", id: "k", name: "stripe", key: KEY, url: "", createdAt: "2026-01-01T00:00:00Z" },
  {
    type: "password",
    id: "t",
    name: "totp",
    username: "",
    password: "",
    totp: "otpauth://totp/x?secret=JBSWY3DPEHPK3PXP",
    url: "",
    createdAt: "x",
  },
  { type: "note", id: "n", name: "note", body: "notes are not scanned", createdAt: "x" },
  {
    type: "password",
    id: "q",
    name: "quoted",
    username: "",
    password: QUOTED,
    url: "",
    createdAt: "x",
  },
  {
    type: "password",
    id: "s",
    name: "short",
    username: "",
    password: "abc",
    url: "",
    createdAt: "x",
  },
];

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "wardrune-leak-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("scanForLeaks", () => {
  it("finds nothing in clean files", async () => {
    writeFileSync(join(dir, "a.jsonl"), '{"text":"nothing here abc"}\n');
    expect(await scanForLeaks(entries, [dir])).toEqual({ hits: [], files: 1, skipped: 0 });
  });

  it("reports entry name, file and line for a planted secret, never the value", async () => {
    const transcript = join(dir, "projects", "x", "session.jsonl");
    mkdirSync(join(dir, "projects", "x"), { recursive: true });
    writeFileSync(
      transcript,
      `${JSON.stringify({ text: QUOTED })}\n` +
        [
          '{"a":1}',
          `{"tool":"curl -H 'Authorization: Bearer ${KEY}'"}`,
          `pw=${SECRET} old-password-1`,
          "seed JBSWY3DPEHPK3PXP",
        ].join("\n"),
    );
    const report = await scanForLeaks(entries, [dir, join(dir, "missing")]);
    expect(report.hits).toEqual(
      expect.arrayContaining([
        { name: "quoted", file: transcript, line: 1 },
        { name: "stripe", file: transcript, line: 3 },
        { name: "github", file: transcript, line: 4 },
        { name: "totp", file: transcript, line: 5 },
      ]),
    );
    // Current and past password on one line: one hit.
    expect(report.hits).toHaveLength(4);
    expect(JSON.stringify(report)).not.toContain(SECRET);
    expect(JSON.stringify(report)).not.toContain(KEY);
  });

  it("stops when aborted", async () => {
    writeFileSync(join(dir, "a"), SECRET);
    await expect(scanForLeaks(entries, [dir], AbortSignal.abort())).rejects.toThrow();
  });

  it("skips binary files, .git, node_modules and symlinks", async () => {
    writeFileSync(
      join(dir, "blob.bin"),
      Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from(SECRET)]),
    );
    for (const sub of [".git", "node_modules"]) {
      mkdirSync(join(dir, sub));
      writeFileSync(join(dir, sub, "f"), SECRET);
    }
    const outside = mkdtempSync(join(tmpdir(), "wardrune-out-"));
    writeFileSync(join(outside, "f"), SECRET);
    symlinkSync(outside, join(dir, "link"));
    try {
      expect(await scanForLeaks(entries, [dir])).toEqual({ hits: [], files: 0, skipped: 1 });
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  it("streams large files and finds a secret split across a read boundary", async () => {
    const lines = 1 << 15; // 32 bytes each: exactly 1 MiB, one read
    const filler = `${"x".repeat(31)}\n`.repeat(lines);
    const pad = "y".repeat(SECRET.length / 2 + 4); // KEY straddles the 1 MiB mark
    const body = `${filler.slice(0, -pad.length - 1)}${pad}${KEY}\nend ${SECRET}`;
    writeFileSync(join(dir, "big.log"), body);
    const report = await scanForLeaks(entries, [dir]);
    expect(report.hits).toEqual([
      { name: "stripe", file: join(dir, "big.log"), line: lines },
      { name: "github", file: join(dir, "big.log"), line: lines + 1 },
    ]);
  });
});
