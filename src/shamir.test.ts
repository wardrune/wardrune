import crypto from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import qrcode from "qrcode-generator";
import { qrText, shareSheets } from "./emergencyKit.js";
import {
  InvalidShareError,
  NotEnoughSharesError,
  ShareChecksumError,
  ShareSetMismatchError,
  combineShares,
  makeShares,
  parseShare,
  recoverPassword,
  splitSecret,
} from "./shamir.js";
import { changeMasterPassword, createVault, loadVault, vaultFingerprint } from "./vault.js";

function subsets<T>(items: T[], size: number): T[][] {
  if (size === 0) return [[]];
  return items.flatMap((item, i) =>
    subsets(items.slice(i + 1), size - 1).map((rest) => [item, ...rest]),
  );
}

describe("shamir", () => {
  it("every K-subset of N recovers the password, in any order", () => {
    const password = "correct horse battery staple ✓";
    for (const [k, n] of [
      [2, 3],
      [3, 5],
      [5, 5],
    ]) {
      const shares = makeShares(password, k, n, "a1b2c3d4").map(parseShare);
      for (const subset of subsets(shares, k)) {
        expect(recoverPassword(subset.reverse(), "a1b2c3d4")).toBe(password);
      }
    }
  });

  it("K-1 shares are refused, and interpolating them gives noise", () => {
    const shares = makeShares("hunter2-hunter2", 3, 5, "a1b2c3d4").map(parseShare);
    expect(() => recoverPassword(shares.slice(0, 2))).toThrow(NotEnoughSharesError);
    const guess = combineShares(shares.slice(0, 2).map(({ x, data }) => ({ x, y: data })));
    expect(guess.toString("utf8")).not.toContain("hunter2");
  });

  it("one share alone is uniform: each byte value shows up across many splits", () => {
    const seen = new Set<number>();
    for (let i = 0; i < 2000; i++) seen.add(splitSecret(Buffer.from([0x42]), 2, 2)[0][0]);
    expect(seen.size).toBeGreaterThan(240);
  });

  it("pads so shares don't reveal the password length", () => {
    const short = parseShare(makeShares("a", 2, 3, "a1b2c3d4")[0]);
    const longer = parseShare(makeShares("a".repeat(29), 2, 3, "a1b2c3d4")[0]);
    expect(short.data.length).toBe(longer.data.length);
  });

  it("catches a tampered or mistyped share by its checksum", () => {
    const [share] = makeShares("pw-pw-pw", 2, 3, "a1b2c3d4");
    const digit = share.length - 20;
    const flipped =
      share.slice(0, digit) + (share[digit] === "0" ? "1" : "0") + share.slice(digit + 1);
    expect(() => parseShare(flipped)).toThrow(ShareChecksumError);
    expect(() => parseShare("hello")).toThrow(InvalidShareError);
  });

  it("accepts a share typed in groups with spaces and line breaks", () => {
    const [share] = makeShares("pw-pw-pw", 2, 3, "a1b2c3d4");
    const typed = share.toUpperCase().replace(/(.{5})/g, "$1 \n");
    expect(parseShare(typed).text).toBe(share);
  });

  it("rejects shares from another set or another vault", () => {
    const a = makeShares("pw-pw-pw", 2, 3, "a1b2c3d4").map(parseShare);
    const b = makeShares("pw-pw-pw", 2, 3, "a1b2c3d4").map(parseShare);
    expect(() => recoverPassword([a[0], b[1]])).toThrow(ShareSetMismatchError);
    expect(() => recoverPassword(a.slice(0, 2), "ffffffff")).toThrow(ShareSetMismatchError);
  });

  it("a duplicated share doesn't count twice", () => {
    const [one] = makeShares("pw-pw-pw", 2, 3, "a1b2c3d4").map(parseShare);
    expect(() => recoverPassword([one, one])).toThrow(NotEnoughSharesError);
  });

  it("prints one sheet per share with its number, K/N, fingerprint, checksum and QR", () => {
    const shares = makeShares(crypto.randomBytes(12).toString("hex"), 2, 3, "a1b2c3d4");
    const sheets = shareSheets(shares, { factors: ["yubikey"], now: new Date("2026-12-09") });
    const pages = sheets.split("\f\n");
    expect(pages).toHaveLength(3);
    expect(pages[1]).toContain("WARDRUNE RECOVERY SHARE 2 OF 3");
    expect(pages[1]).toContain("Any 2 of the 3 shares");
    expect(pages[1]).toContain("Vault fingerprint: a1b2c3d4");
    expect(pages[1]).toContain(`Checksum: ${parseShare(shares[1]).checksum}`);
    expect(pages[1]).toContain("needs its yubikey: shares alone won't open it");
    expect(pages[1]).toMatch(/[█▀▄]{7}/);
    // The text form on the sheet parses back to the same share.
    const typed = pages[1].split("\n").filter((line) => /^ {2}(wsh1|[0-9a-f])/.test(line));
    expect(parseShare(typed.join("")).text).toBe(shares[1]);
  });

  it("shares made for a vault open it, and stop matching after change-master", async () => {
    const previous = process.env.WARDRUNE_HOME;
    process.env.WARDRUNE_HOME = await mkdtemp(path.join(os.tmpdir(), "wardrune-shamir-"));
    try {
      const session = await createVault("master-key");
      expect(vaultFingerprint()).toBe(vaultFingerprint(session.salt));
      const shares = makeShares("master-key", 2, 3, vaultFingerprint()).map(parseShare);
      const password = recoverPassword([shares[2], shares[0]], vaultFingerprint());
      const opened = await loadVault(password);
      await changeMasterPassword(opened, password, "new-key");
      expect(() => recoverPassword(shares.slice(0, 2), vaultFingerprint())).toThrow(
        ShareSetMismatchError,
      );
    } finally {
      await rm(process.env.WARDRUNE_HOME, { recursive: true, force: true });
      if (previous === undefined) delete process.env.WARDRUNE_HOME;
      else process.env.WARDRUNE_HOME = previous;
    }
  });

  it("draws the QR as ink on paper, module for module", () => {
    const data = makeShares("pw-pw-pw", 2, 3, "a1b2c3d4")[0];
    const qr = qrcode(0, "M");
    qr.addData(data);
    qr.make();
    const size = qr.getModuleCount();
    const rows = qrText(data).split("\n");
    for (let row = 0; row < size; row++) {
      for (let col = 0; col < size; col++) {
        const ch = rows[(row + 2) >> 1][col + 4] ?? " ";
        const ink = (row + 2) % 2 === 0 ? "█▀".includes(ch) : "█▄".includes(ch);
        expect(ink).toBe(qr.isDark(row, col));
      }
    }
  });
});
