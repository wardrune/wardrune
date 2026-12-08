import { createHmac, randomBytes } from "node:crypto";
import { open, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { VaultEntry } from "./types.js";

/** Shorter values match too much ordinary text to be worth reporting. */
export const MIN_SECRET_LENGTH = 6;
/** Bytes per read; a file of any size streams through this. */
const CHUNK = 1 << 20;
/** Bytes sniffed for a NUL to call a file binary. */
const SNIFF = 8192;
const SKIP_DIRS = new Set([".git", "node_modules"]);

/** Where an agent transcript lives on this machine (Claude Code). */
export function defaultTranscriptDirs(): string[] {
  return [join(homedir(), ".claude", "projects")];
}

export type LeakHit = { name: string; file: string; line: number };
export type LeakReport = { hits: LeakHit[]; files: number; skipped: number };

type Needle = { len: number; digest: string; name: string };

/**
 * Hashed vault secrets. Holds an HMAC (random key, this scan only) of each secret plus a
 * rolling hash of its first bytes, never the value.
 */
class Needles {
  private readonly key = randomBytes(32);
  readonly byPrefix = new Map<number, Needle[]>();
  maxLen = 0;

  add(name: string, value: string | null | undefined): void {
    if (!value || value.length < MIN_SECRET_LENGTH) return;
    // Transcripts are JSON lines: also look for the value as it appears inside a JSON string.
    const escaped = JSON.stringify(value).slice(1, -1);
    if (escaped !== value) this.addBytes(name, escaped);
    this.addBytes(name, value);
  }

  private addBytes(name: string, value: string): void {
    const bytes = Buffer.from(value, "utf8");
    const needle = { len: bytes.length, digest: this.digest(bytes), name };
    const prefix = rolling(bytes, 0);
    const list = this.byPrefix.get(prefix) ?? [];
    if (!list.some((n) => n.digest === needle.digest && n.name === name)) list.push(needle);
    this.byPrefix.set(prefix, list);
    this.maxLen = Math.max(this.maxLen, bytes.length);
    bytes.fill(0);
  }

  digest(bytes: Uint8Array): string {
    return createHmac("sha256", this.key).update(bytes).digest("hex");
  }
}

const BASE = 257;
// BASE ** (MIN_SECRET_LENGTH - 1) mod 2^32, to drop the leading byte.
const TOP = Array.from({ length: MIN_SECRET_LENGTH - 1 }).reduce<number>(
  (acc) => Math.imul(acc, BASE) >>> 0,
  1,
);

/** 32-bit polynomial hash of `MIN_SECRET_LENGTH` bytes at `at`. */
function rolling(buf: Uint8Array, at: number): number {
  let h = 0;
  for (let i = 0; i < MIN_SECRET_LENGTH; i++) h = (Math.imul(h, BASE) + buf[at + i]) >>> 0;
  return h;
}

/** Secrets worth looking for: passwords (current and past), API keys, TOTP seeds. */
function needlesFor(entries: VaultEntry[]): Needles {
  const needles = new Needles();
  for (const entry of entries) {
    if (entry.type === "password") {
      needles.add(entry.name, entry.password);
      needles.add(entry.name, entry.totp);
      if (entry.totp?.startsWith("otpauth:")) {
        needles.add(
          entry.name,
          URL.canParse(entry.totp)
            ? (new URL(entry.totp).searchParams.get("secret") ?? undefined)
            : undefined,
        );
      }
      for (const old of entry.passwordHistory ?? []) needles.add(entry.name, old.password);
    } else if (entry.type === "apiKey") {
      needles.add(entry.name, entry.key);
    }
  }
  return needles;
}

async function* walk(dir: string): AsyncGenerator<string> {
  let items: import("node:fs").Dirent[];
  try {
    items = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const item of items) {
    const path = join(dir, item.name);
    // Symlinks are neither: never followed out of the chosen folders.
    if (item.isDirectory() && !SKIP_DIRS.has(item.name)) yield* walk(path);
    else if (item.isFile()) yield path;
  }
}

/** Hits in one file, or null when it is binary or unreadable. */
async function scanFile(file: string, needles: Needles): Promise<LeakHit[] | null> {
  let handle: Awaited<ReturnType<typeof open>>;
  try {
    handle = await open(file, "r");
  } catch {
    return null;
  }
  const hits = new Map<string, LeakHit>();
  try {
    let carry = Buffer.alloc(0);
    let line = 1;
    let first = true;
    for (;;) {
      const chunk = Buffer.alloc(CHUNK);
      const { bytesRead } = await handle.read(chunk, 0, CHUNK, null);
      const eof = bytesRead === 0;
      const fresh = chunk.subarray(0, bytesRead);
      if (first && fresh.subarray(0, SNIFF).includes(0)) return null;
      first = false;
      const buf = carry.length ? Buffer.concat([carry, fresh]) : fresh;
      // Starts past `stop` wait for the next chunk unless this is the end.
      const stop = eof ? buf.length : Math.max(0, buf.length - needles.maxLen + 1);
      let h = buf.length >= MIN_SECRET_LENGTH ? rolling(buf, 0) : 0;
      for (let i = 0; i < stop; i++) {
        if (i > 0 && i + MIN_SECRET_LENGTH <= buf.length) {
          h =
            (Math.imul(h - Math.imul(buf[i - 1], TOP), BASE) + buf[i + MIN_SECRET_LENGTH - 1]) >>>
            0;
        }
        if (i + MIN_SECRET_LENGTH <= buf.length) {
          for (const n of needles.byPrefix.get(h) ?? []) {
            if (
              i + n.len <= buf.length &&
              needles.digest(buf.subarray(i, i + n.len)) === n.digest
            ) {
              hits.set(`${n.name}\n${line}`, { name: n.name, file, line });
            }
          }
        }
        if (buf[i] === 0x0a) line++;
      }
      if (eof) break;
      carry = Buffer.from(buf.subarray(stop));
    }
  } catch {
    // ponytail: unreadable part-way; keep what was found, count it skipped only if nothing was.
    if (hits.size === 0) return null;
  } finally {
    await handle.close();
  }
  return [...hits.values()];
}

/**
 * Look for vault secrets in files under `dirs`, offline. Reports entry name, file and line;
 * never the value. Skips binary files, `.git`, `node_modules` and symlinks.
 */
export async function scanForLeaks(
  entries: VaultEntry[],
  dirs: string[],
  signal?: AbortSignal,
): Promise<LeakReport> {
  const needles = needlesFor(entries);
  const report: LeakReport = { hits: [], files: 0, skipped: 0 };
  if (needles.byPrefix.size === 0) return report;
  for (const dir of new Set(dirs)) {
    for await (const file of walk(dir)) {
      signal?.throwIfAborted();
      const hits = await scanFile(file, needles);
      if (hits) {
        report.files++;
        report.hits.push(...hits);
      } else report.skipped++;
    }
  }
  return report;
}
