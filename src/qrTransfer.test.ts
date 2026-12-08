import { createDecipheriv, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { connect } from "node:tls";
import { afterEach, describe, expect, it } from "vitest";
import { openKeyRelease } from "./qrListener.js";
import {
  BATCH_LIMIT,
  BOOKMARK_TOO_LARGE,
  encodeBatch,
  encodeBatchOffer,
  encodeBookmark,
  encodePassword,
  QrTransferError,
  sealBatch,
  sealPassword,
  sendableEntries,
  TOTP_TOO_LARGE,
} from "./qrTransfer.js";
import type { PasswordFields, VaultEntry } from "./types.js";

const fixture = JSON.parse(
  readFileSync(new URL("../apple/Tests/Fixtures/qr-transfer.json", import.meta.url), "utf8"),
) as {
  now: number;
  response: string;
  key: string;
  fields: Omit<PasswordFields, "type"> & { tags: string[] };
};

const fields: PasswordFields & { tags: string[] } = { type: "password", ...fixture.fields };
const fixtureKey = Buffer.from(fixture.key, "base64url");
const offer = {
  token: Buffer.alloc(16, 1),
  fingerprint: Buffer.alloc(32, 2),
  expiresAt: fixture.now + 120_000,
  addresses: ["192.168.10.11"],
  port: 12345,
};
const code = "00765432";
let active: AbortController | undefined;
afterEach(() => active?.abort());

function open(qr: string, key: Buffer) {
  const parts = qr.split(".");
  const packet = Buffer.from(parts.pop() ?? "", "base64url");
  const decipher = createDecipheriv("aes-256-gcm", key, packet.subarray(0, 12));
  decipher.setAAD(Buffer.from(parts.join(".")));
  decipher.setAuthTag(packet.subarray(-16));
  return JSON.parse(
    Buffer.concat([decipher.update(packet.subarray(12, -16)), decipher.final()]).toString("utf8"),
  );
}

function getKey(port: number, fingerprint: Buffer, token: Buffer, pin: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const client = connect(
      { host: "127.0.0.1", port, rejectUnauthorized: false, minVersion: "TLSv1.3" },
      () => {
        const cert = client.getPeerCertificate();
        if (!cert?.raw || !createHash("sha256").update(cert.raw).digest().equals(fingerprint)) {
          client.destroy(new Error("Certificate mismatch"));
          return;
        }
        client.write(Buffer.concat([Buffer.from("WRK2"), token, Buffer.from(pin)]));
      },
    );
    const bytes: Buffer[] = [];
    client.on("error", reject);
    client.on("data", (chunk: Buffer) => bytes.push(chunk));
    client.on("end", () => resolve(Buffer.concat(bytes)));
    client.setTimeout(2_000, () => client.destroy(new Error("Timed out")));
  });
}

describe("one-scan password QR", () => {
  it("binds Unicode fields to the Wi-Fi and certificate details without exposing them", () => {
    const qr = sealPassword(encodePassword(fields), fixtureKey, offer);
    expect(qr).not.toContain(fields.password);
    expect(qr).not.toContain(code);
    expect(open(qr, fixtureKey)).toEqual(fixture.fields);
    expect(open(fixture.response, fixtureKey)).toEqual(fixture.fields);
    expect(() => open(qr.replace(".12345.", ".12346."), fixtureKey)).toThrow();
  });

  it("marks the payload secret only when asked", () => {
    const fields: PasswordFields = {
      type: "password",
      name: "n",
      username: "u",
      password: "p",
      url: "",
    };
    expect(JSON.parse(encodePassword(fields).toString())).not.toHaveProperty("secret");
    expect(JSON.parse(encodePassword(fields, { secret: true }).toString()).secret).toBe(true);
  });

  it("sends the TOTP secret only when the entry has one, and names it when too large", () => {
    const fields: PasswordFields = {
      type: "password",
      name: "n",
      username: "u",
      password: "p",
      url: "",
    };
    expect(JSON.parse(encodePassword(fields).toString())).not.toHaveProperty("totp");
    expect(JSON.parse(encodePassword({ ...fields, totp: "  " }).toString())).not.toHaveProperty(
      "totp",
    );
    const uri = "otpauth://totp/Example:u?secret=GEZDGNBVGY3TQOJQ&issuer=Example";
    expect(JSON.parse(encodePassword({ ...fields, totp: ` ${uri} ` }).toString()).totp).toBe(uri);
    expect(() => encodePassword({ ...fields, password: "a".repeat(440), totp: uri })).toThrow(
      TOTP_TOO_LARGE,
    );
    expect(() => encodePassword({ ...fields, password: "a".repeat(600), totp: uri })).toThrow(
      "This entry is too large",
    );
  });

  it("sends a bookmark as resolved http(s) links, dropping lines with nothing to open", () => {
    const bookmark = {
      type: "bookmark" as const,
      name: "Friends",
      site: "github" as const,
      links: ["@octo", "https://x.com/a?b=1", " "],
      tags: ["fun"],
    };
    expect(JSON.parse(encodeBookmark(bookmark).toString())).toEqual({
      kind: "bookmark",
      name: "Friends",
      links: ["https://github.com/octo", "https://x.com/a?b=1"],
      tags: ["fun"],
    });
    expect(JSON.parse(encodeBookmark(bookmark, { secret: true }).toString()).secret).toBe(true);
    expect(() =>
      encodeBookmark({ ...bookmark, links: Array.from({ length: 30 }, (_, i) => `user${i}`) }),
    ).toThrow(BOOKMARK_TOO_LARGE);
  });

  it("counts UTF-8 bytes and accepts the exact payload limit", () => {
    const base = { ...fields, password: "" };
    const padding = 512 - encodePassword(base).length;
    const atLimit = encodePassword({ ...base, password: "a".repeat(padding) });
    expect(atLimit.byteLength).toBe(512);
    expect(sealPassword(atLimit, fixtureKey, offer).length).toBeLessThan(900);
    expect(() => encodePassword({ ...base, password: `${"a".repeat(padding - 1)}é` })).toThrow(
      "too large",
    );
  });

  it("checks the certificate and code, then releases the QR key once", async () => {
    active = new AbortController();
    const transfer = await openKeyRelease(code, active.signal);
    const qr = sealPassword(encodePassword(fields), transfer.contentKey, {
      ...transfer,
      addresses: offer.addresses,
    });
    await expect(getKey(transfer.port, offer.fingerprint, transfer.token, code)).rejects.toThrow(
      "Certificate mismatch",
    );
    expect(
      await getKey(transfer.port, transfer.fingerprint, transfer.token, "00000000"),
    ).toHaveLength(0);
    const key = await getKey(transfer.port, transfer.fingerprint, transfer.token, code);
    expect(open(qr, key)).toEqual(fixture.fields);
    expect(await transfer.done).toBe("received");
    await expect(
      getKey(transfer.port, transfer.fingerprint, transfer.token, code),
    ).rejects.toThrow();
  });

  it("shuts down after five incorrect guesses for a scanned token", async () => {
    active = new AbortController();
    const transfer = await openKeyRelease(code, active.signal);
    for (let i = 0; i < 4; i++) {
      expect(
        await getKey(transfer.port, transfer.fingerprint, transfer.token, "12341234"),
      ).toHaveLength(0);
    }
    await getKey(transfer.port, transfer.fingerprint, transfer.token, "12341234").catch(
      () => undefined,
    );
    expect(await transfer.done).toBe("too-many-attempts");
    await expect(
      getKey(transfer.port, transfer.fingerprint, transfer.token, code),
    ).rejects.toThrow();
  });

  it("closes the socket and invalidates the QR when the TUI locks", async () => {
    active = new AbortController();
    const transfer = await openKeyRelease(code, active.signal);
    active.abort();
    expect(await transfer.done).toBe("closed");
    expect(transfer.contentKey.every((byte) => byte === 0)).toBe(true);
    await expect(
      getKey(transfer.port, transfer.fingerprint, transfer.token, code),
    ).rejects.toThrow();
  });
});

describe("send all", () => {
  const stamp = { createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" };
  const vault: VaultEntry[] = [
    { id: "p1", type: "password", ...fixture.fields, totp: " JBSWY3DPEHPK3PXP ", ...stamp },
    { id: "b1", type: "bookmark", name: "Friends", site: "github", links: ["octocat"], ...stamp },
    { id: "n1", type: "note", name: "Note", body: "not sent", ...stamp },
  ] as VaultEntry[];

  it("sends passwords and bookmarks with their ids, never notes or a secret flag", () => {
    const batch = JSON.parse(encodeBatch(sendableEntries(vault)).toString("utf8"));
    expect(batch).toEqual({
      kind: "batch",
      entries: [
        { id: "p1", ...fixture.fields, totp: "JBSWY3DPEHPK3PXP" },
        {
          id: "b1",
          kind: "bookmark",
          name: "Friends",
          links: ["https://github.com/octocat"],
          tags: [],
        },
      ],
    });
  });

  it("refuses a batch over the limit", () => {
    const big = { ...vault[0], password: "x".repeat(BATCH_LIMIT) } as VaultEntry;
    expect(() => encodeBatch(sendableEntries([big]))).toThrow(QrTransferError);
  });

  it("writes the sealed batch after the key on the same pinned socket", async () => {
    active = new AbortController();
    const payload = encodeBatch(sendableEntries(vault));
    const expected = JSON.parse(payload.toString("utf8"));
    const transfer = await openKeyRelease(code, active.signal, (key, token) =>
      sealBatch(payload, key, token),
    );
    const qr = sealPassword(encodeBatchOffer(2), transfer.contentKey, {
      ...transfer,
      addresses: offer.addresses,
    });
    const reply = await getKey(transfer.port, transfer.fingerprint, transfer.token, code);
    const key = reply.subarray(0, 32);
    expect(open(qr, key)).toEqual({ kind: "batch", count: 2 });
    const body = reply.subarray(32);
    const decipher = createDecipheriv("aes-256-gcm", key, body.subarray(0, 12));
    decipher.setAAD(Buffer.concat([Buffer.from("WRB1"), transfer.token]));
    decipher.setAuthTag(body.subarray(-16));
    const plain = Buffer.concat([decipher.update(body.subarray(12, -16)), decipher.final()]);
    expect(JSON.parse(plain.toString("utf8"))).toEqual(expected);
    expect(await transfer.done).toBe("received");
  });
});
