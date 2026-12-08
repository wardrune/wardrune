import crypto from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import qrcode from "qrcode-generator";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  PaperHashError,
  PaperMissingError,
  PaperPartError,
  paperHtml,
  paperParts,
  readPaperInput,
  rebuildFromParts,
} from "./paperVault.js";
import {
  addEntry,
  createVault,
  getVaultPath,
  loadVault,
  restoreVaultText,
  saveVault,
  vaultFingerprint,
} from "./vault.js";

const SECRET = "paper-secret-Qz8";

describe("paper vault copy", () => {
  const previous = process.env.WARDRUNE_HOME;
  let home: string;
  let file: Buffer;

  beforeEach(async () => {
    home = await mkdtemp(path.join(os.tmpdir(), "wardrune-paper-"));
    process.env.WARDRUNE_HOME = path.join(home, "a");
    let session = await createVault("master-key");
    // Random notes don't compress, so the copy spans several parts and pages.
    for (let i = 0; i < 12; i++) {
      session = addEntry(session, {
        type: "note",
        name: `note ${i}`,
        body: crypto.randomBytes(300).toString("base64"),
      });
    }
    session = addEntry(session, {
      type: "password",
      name: "bank",
      username: "me",
      password: SECRET,
      url: "",
    });
    await saveVault(session);
    file = await readFile(getVaultPath());
  });

  afterEach(async () => {
    await rm(home, { recursive: true, force: true });
    if (previous === undefined) delete process.env.WARDRUNE_HOME;
    else process.env.WARDRUNE_HOME = previous;
  });

  it("vault → parts → shuffled → byte-identical vault that opens with the master password", async () => {
    const { parts } = paperParts(file);
    expect(parts.length).toBeGreaterThan(4);
    const shuffled = [...parts, parts[1]].sort(() => Math.random() - 0.5);
    const rebuilt = rebuildFromParts(["noise", ...shuffled, ""]);
    expect(rebuilt.equals(file)).toBe(true);

    process.env.WARDRUNE_HOME = path.join(home, "b");
    await restoreVaultText(rebuilt.toString("utf8"));
    expect((await readFile(getVaultPath())).equals(file)).toBe(true);
    const opened = await loadVault("master-key");
    expect(opened.payload.entries.some((entry) => entry.name === "bank")).toBe(true);
  });

  it("names the missing part and its page", () => {
    const { parts } = paperParts(file);
    const without = parts.filter((_, i) => i !== 5);
    expect(() => rebuildFromParts(without)).toThrow(PaperMissingError);
    expect(() => rebuildFromParts(without)).toThrow(/part 6 \(page 2\)/);
  });

  it("names a damaged part and its page", () => {
    const { parts } = paperParts(file);
    const damaged = [...parts];
    const body = damaged[2];
    damaged[2] = body.slice(0, -1) + (body.endsWith("A") ? "B" : "A");
    expect(() => rebuildFromParts(damaged)).toThrow(PaperPartError);
    expect(() => rebuildFromParts(damaged)).toThrow(/Damaged: part 3 \(page 1\)/);
    // A good scan of the same part elsewhere wins over the damaged one.
    expect(rebuildFromParts([...damaged, parts[2]]).equals(file)).toBe(true);
    // Characters no QR part can hold still count as damage, not as a missing part.
    damaged[2] = `${body.slice(0, -1)}+`;
    expect(() => rebuildFromParts(damaged)).toThrow(/Damaged: part 3/);
  });

  it("refuses parts from two different copies", () => {
    const a = paperParts(file).parts;
    const b = paperParts(Buffer.concat([file, Buffer.from(" ")])).parts;
    expect(() => rebuildFromParts([a[0], b[1]])).toThrow(/different paper copy/);
    expect(() => rebuildFromParts(["hello"])).toThrow(PaperPartError);
  });

  it("checks the whole-file hash", () => {
    const { parts } = paperParts(file);
    const other = paperParts(Buffer.from("x")).parts[0];
    // Same id and part count, different content, valid part checks: forge one part.
    const [, head, id] = /^wrp1:(1\/\d+):([0-9a-f]{16}):/.exec(parts[0]) ?? [];
    const body = other.split(":").pop() ?? "";
    const check = crypto.createHash("sha256").update(`${head}:${id}:${body}`).digest("hex");
    const forged = `wrp1:${head}:${id}:${check.slice(0, 8)}:${body}`;
    expect(() => rebuildFromParts([forged, ...parts.slice(1)])).toThrow(PaperHashError);
  });

  it("prints only the encrypted envelope, with pages, fingerprint, date and hash", () => {
    const { html, pages, parts } = paperHtml(file, {
      fingerprint: vaultFingerprint(),
      factors: ["yubikey"],
      now: new Date("2026-12-09T00:00:00Z"),
    });
    expect(pages).toBe(Math.ceil(parts / 4) + 1);
    expect(html).toContain(`page 1 of ${pages}`);
    expect(html).toContain(`vault ${vaultFingerprint()}`);
    expect(html).toContain("2026-12-09");
    expect(html).toContain(crypto.createHash("sha256").update(file).digest("hex"));
    expect(html).toContain("needs its yubikey");
    expect(html).toContain("wardrune restore --paper");
    expect(html.match(/<svg/g)).toHaveLength(parts);
    expect(html).not.toContain(SECRET);
    expect(html).not.toContain("bank");
  });

  it("reads parts from a text file, one per line", async () => {
    const list = path.join(home, "codes.txt");
    await writeFile(list, `${paperParts(file).parts.reverse().join("\n")}\n`);
    expect(rebuildFromParts(await readPaperInput(list)).equals(file)).toBe(true);
  });

  it.skipIf(process.platform !== "darwin")(
    "reads QR codes from a folder of images on macOS",
    async () => {
      const scans = path.join(home, "scans");
      await import("node:fs/promises").then(({ mkdir }) => mkdir(scans));
      const { parts } = paperParts(file);
      for (const [i, text] of parts.entries()) {
        const qr = qrcode(0, "M");
        qr.addData(text, "Byte");
        qr.make();
        const gif = qr.createDataURL(4, 16).split(",")[1];
        await writeFile(path.join(scans, `scan-${parts.length - i}.gif`), gif, "base64");
      }
      expect(rebuildFromParts(await readPaperInput(scans)).equals(file)).toBe(true);
    },
    30_000,
  );
});
