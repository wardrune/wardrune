import { createPrivateKey, type KeyObject, sign } from "node:crypto";
import { chmodSync, mkdirSync, unlinkSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import path from "node:path";
import { AGENT_PROMPT_TIMEOUT_MS } from "./agentGate.js";
import type { VaultEntry } from "./types.js";
import { getVaultDir } from "./vault.js";

/**
 * SSH agent (TIM-179). The running TUI answers the ssh-agent protocol on
 * `ssh-agent.sock` for private keys attached to main-vault entries tagged `ssh-agent`.
 * It lists public keys and signs after an approval in the TUI; private keys never
 * leave the process. Only REQUEST_IDENTITIES and SIGN_REQUEST are served; adding,
 * removing, locking and every extension get SSH_AGENT_FAILURE.
 */

export const SSH_AGENT_TAG = "ssh-agent";
const FAILURE = 5;
const REQUEST_IDENTITIES = 11;
const IDENTITIES_ANSWER = 12;
const SIGN_REQUEST = 13;
const SIGN_RESPONSE = 14;
const RSA_SHA2_256 = 2;
const RSA_SHA2_512 = 4;
/** OpenSSH's own cap on an agent message. */
const MAX_MESSAGE_BYTES = 256 * 1024;

export type SshKey = {
  /** `<entry id>#<attachment id>`: what a lease covers. */
  id: string;
  /** Shown in the prompt and log, and as the key comment. */
  name: string;
  /** Public key in SSH wire format. */
  blob: Buffer;
  key: KeyObject;
};

/** What the server needs from the TUI. Null from `sign` answers SSH_AGENT_FAILURE. */
export type SshAgentHandler = {
  identities: () => SshKey[];
  sign: (blob: Buffer, data: Buffer, flags: number) => Promise<Buffer | null>;
};

const u32 = (n: number) => {
  const out = Buffer.alloc(4);
  out.writeUInt32BE(n);
  return out;
};
const str = (value: Buffer | string) => {
  const bytes = typeof value === "string" ? Buffer.from(value) : value;
  return Buffer.concat([u32(bytes.length), bytes]);
};
/** SSH mpint from unsigned big-endian bytes. */
const mpint = (bytes: Buffer) => {
  let start = 0;
  while (start < bytes.length && bytes[start] === 0) start++;
  const trimmed = bytes.subarray(start);
  return str(trimmed[0] & 0x80 ? Buffer.concat([Buffer.alloc(1), trimmed]) : trimmed);
};

/** Reads SSH wire fields; throws on a short buffer. */
class Reader {
  #at = 0;
  constructor(readonly buf: Buffer) {}
  u32(): number {
    if (this.#at + 4 > this.buf.length) throw new Error("short");
    const n = this.buf.readUInt32BE(this.#at);
    this.#at += 4;
    return n;
  }
  bytes(): Buffer {
    const n = this.u32();
    if (this.#at + n > this.buf.length) throw new Error("short");
    const out = this.buf.subarray(this.#at, this.#at + n);
    this.#at += n;
    return out;
  }
  text(): string {
    return this.bytes().toString("utf8");
  }
  byte(): number {
    if (this.#at >= this.buf.length) throw new Error("short");
    return this.buf[this.#at++];
  }
  get done(): boolean {
    return this.#at === this.buf.length;
  }
}

const b64url = (bytes: Buffer) => {
  let start = 0;
  while (start < bytes.length - 1 && bytes[start] === 0) start++;
  return bytes.subarray(start).toString("base64url");
};
const big = (bytes: Buffer) => BigInt(`0x${bytes.toString("hex") || "0"}`);
const unbig = (n: bigint) => {
  const hex = n.toString(16);
  return Buffer.from(hex.length % 2 ? `0${hex}` : hex, "hex");
};

/** An unencrypted `openssh-key-v1` private key (ed25519 or RSA), else null. */
function parseOpenSsh(text: string): KeyObject | null {
  const body = text.match(
    /-----BEGIN OPENSSH PRIVATE KEY-----([\s\S]+?)-----END OPENSSH PRIVATE KEY-----/,
  )?.[1];
  if (!body) return null;
  const buf = Buffer.from(body.replace(/\s+/g, ""), "base64");
  const magic = Buffer.from("openssh-key-v1\0");
  if (!buf.subarray(0, magic.length).equals(magic)) return null;
  const outer = new Reader(buf.subarray(magic.length));
  // ponytail: passphrase-protected keys (bcrypt-pbkdf) are skipped; store them unencrypted in the vault.
  if (outer.text() !== "none" || outer.text() !== "none") return null;
  outer.bytes(); // kdf options
  if (outer.u32() !== 1) return null;
  outer.bytes(); // public key
  const inner = new Reader(outer.bytes());
  const check = inner.u32();
  if (check !== inner.u32()) return null;
  const type = inner.text();
  if (type === "ssh-ed25519") {
    const pub = inner.bytes();
    const priv = inner.bytes();
    if (pub.length !== 32 || priv.length !== 64) return null;
    return createPrivateKey({
      key: {
        kty: "OKP",
        crv: "Ed25519",
        d: priv.subarray(0, 32).toString("base64url"),
        x: pub.toString("base64url"),
      },
      format: "jwk",
    });
  }
  if (type === "ssh-rsa") {
    const [n, e, d, iqmp, p, q] = Array.from({ length: 6 }, () => inner.bytes());
    const dn = big(d);
    return createPrivateKey({
      key: {
        kty: "RSA",
        n: b64url(n),
        e: b64url(e),
        d: b64url(d),
        p: b64url(p),
        q: b64url(q),
        dp: unbig(dn % (big(p) - 1n)).toString("base64url"),
        dq: unbig(dn % (big(q) - 1n)).toString("base64url"),
        qi: b64url(iqmp),
      },
      format: "jwk",
    });
  }
  return null;
}

/** An unencrypted ed25519 or RSA private key in OpenSSH or PEM form, else null. */
export function parsePrivateKey(text: string): KeyObject | null {
  try {
    const key = text.includes("OPENSSH PRIVATE KEY")
      ? parseOpenSsh(text)
      : createPrivateKey({ key: text, format: "pem" });
    return key && ["ed25519", "rsa"].includes(key.asymmetricKeyType ?? "") ? key : null;
  } catch {
    return null;
  }
}

/** The public key in SSH wire format. */
export function publicBlob(key: KeyObject): Buffer {
  const jwk = key.export({ format: "jwk" });
  if (key.asymmetricKeyType === "ed25519") {
    return Buffer.concat([str("ssh-ed25519"), str(Buffer.from(jwk.x ?? "", "base64url"))]);
  }
  return Buffer.concat([
    str("ssh-rsa"),
    mpint(Buffer.from(jwk.e ?? "", "base64url")),
    mpint(Buffer.from(jwk.n ?? "", "base64url")),
  ]);
}

/** Private keys attached to `ssh-agent` entries. Parsed on each call; nothing is cached. */
export function sshKeys(entries: readonly VaultEntry[]): SshKey[] {
  return entries.flatMap((entry) =>
    entry.tags?.includes(SSH_AGENT_TAG)
      ? (entry.attachments ?? []).flatMap((attachment) => {
          const key = parsePrivateKey(Buffer.from(attachment.data, "base64").toString("utf8"));
          if (!key) return [];
          const count = entry.attachments?.length ?? 0;
          return [
            {
              id: `${entry.id}#${attachment.id}`,
              name: count > 1 ? `${entry.name} (${attachment.name})` : entry.name,
              blob: publicBlob(key),
              key,
            },
          ];
        })
      : [],
  );
}

/**
 * The signature algorithm for a request, or null for one we refuse: RSA with SHA-1
 * (no rsa-sha2 flag), which OpenSSH itself no longer offers.
 */
export function signatureAlgorithm(key: SshKey, flags: number): string | null {
  if (key.key.asymmetricKeyType === "ed25519") return "ssh-ed25519";
  if (flags & RSA_SHA2_512) return "rsa-sha2-512";
  if (flags & RSA_SHA2_256) return "rsa-sha2-256";
  return null;
}

const HASHES: Record<string, string | null> = {
  "ssh-ed25519": null,
  "rsa-sha2-256": "sha256",
  "rsa-sha2-512": "sha512",
};

/** The SSH signature blob, or null when `signatureAlgorithm` refuses the request. */
export function signWith(key: SshKey, data: Buffer, flags: number): Buffer | null {
  const alg = signatureAlgorithm(key, flags);
  return alg ? Buffer.concat([str(alg), str(sign(HASHES[alg], data, key.key))]) : null;
}

/** Printable, short: names come from the client and land in the prompt and log. */
const clean = (text: string) => text.replace(/[^\x20-\x7e]/g, "?").slice(0, 64);

/**
 * What the signature is for, as the prompt and log show it: an SSH login (as which
 * user) or an `ssh-keygen -Y sign` signature (in which namespace, `git` for commits).
 * ponytail: the host isn't shown; it needs the session-bind@openssh.com extension.
 */
export function describeSignData(data: Buffer): string {
  try {
    if (data.subarray(0, 6).toString("latin1") === "SSHSIG") {
      return `sign ${clean(new Reader(data.subarray(6)).text())} data`;
    }
    const reader = new Reader(data);
    reader.bytes(); // session id
    if (reader.byte() === 50) return `log in as ${clean(reader.text())}`;
  } catch {
    // Not a shape we know.
  }
  return "sign unknown data";
}

/** One agent request's reply body (type byte + payload), framed by the caller. */
async function reply(handler: SshAgentHandler, message: Buffer): Promise<Buffer> {
  const fail = Buffer.from([FAILURE]);
  try {
    if (message[0] === REQUEST_IDENTITIES && message.length === 1) {
      const keys = handler.identities();
      return Buffer.concat([
        Buffer.from([IDENTITIES_ANSWER]),
        u32(keys.length),
        ...keys.flatMap((key) => [str(key.blob), str(key.name)]),
      ]);
    }
    if (message[0] === SIGN_REQUEST) {
      const reader = new Reader(message.subarray(1));
      const blob = reader.bytes();
      const data = reader.bytes();
      const flags = reader.u32();
      if (!reader.done) return fail;
      const signature = await handler.sign(blob, data, flags);
      return signature ? Buffer.concat([Buffer.from([SIGN_RESPONSE]), str(signature)]) : fail;
    }
  } catch {
    // Malformed request or a failed signature: refuse it.
  }
  return fail;
}

export function getSshAgentSocketPath(): string {
  return path.join(getVaultDir(), "ssh-agent.sock");
}

/**
 * Listen on `$WARDRUNE_HOME/ssh-agent.sock` (0600 in the 0700 vault dir). Only the
 * instance-lock holder calls this, so a leftover socket file is ours to remove.
 * Requests on one connection are answered in order. Resolves to a close function.
 */
export async function startSshAgent(
  handler: SshAgentHandler,
  file = getSshAgentSocketPath(),
): Promise<() => Promise<void>> {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  try {
    unlinkSync(file);
  } catch {
    // No leftover socket.
  }
  const sockets = new Set<Socket>();
  // ponytail: no inode check like wardrune.sock's; a process that swaps this socket sees only
  // what is asked to be signed, and every signature still needs approval here.
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    socket.on("error", () => socket.destroy());
    // ssh keeps the connection open for its whole session; only a stalled prompt times out.
    socket.setTimeout(AGENT_PROMPT_TIMEOUT_MS + 60_000, () => socket.destroy());
    let buffered = Buffer.alloc(0);
    let queue = Promise.resolve();
    let pending = 0;
    socket.on("data", (chunk: Buffer) => {
      buffered = Buffer.concat([buffered, chunk]);
      while (buffered.length >= 4) {
        const length = buffered.readUInt32BE(0);
        if (length === 0 || length > MAX_MESSAGE_BYTES) {
          socket.destroy();
          return;
        }
        if (buffered.length < 4 + length) return;
        // A client waits for each reply; more than a few queued requests is abuse.
        if (++pending > 4) {
          socket.destroy();
          return;
        }
        const message = buffered.subarray(4, 4 + length);
        buffered = buffered.subarray(4 + length);
        queue = queue.then(async () => {
          const body = await reply(handler, message);
          pending--;
          if (!socket.destroyed) socket.write(Buffer.concat([u32(body.length), body]));
        });
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(file, () => {
      server.off("error", reject);
      resolve();
    });
  });
  chmodSync(file, 0o600);
  return () =>
    new Promise<void>((resolve) => {
      for (const socket of sockets) socket.destroy();
      server.close(() => resolve());
    });
}
