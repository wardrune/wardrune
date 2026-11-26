import {
  closeSync,
  linkSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import { VaultLockedError, getVaultDir } from "./vault.js";

function errorCode(err: unknown): unknown {
  return typeof err === "object" && err !== null && "code" in err
    ? (err as { code: unknown }).code
    : undefined;
}

export function getLockPath(): string {
  return path.join(getVaultDir(), "wardrune.lock");
}

type LockOwner = {
  pid: number;
  /** Kernel start time of the owner (Linux `/proc/<pid>/stat` field 22), if known. */
  start?: string;
};

/**
 * Start time of a process on Linux, used to tell a live owner apart from an
 * unrelated process that reused its pid. Undefined where /proc is unavailable.
 */
export function processStartTime(pid: number): string | undefined {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    // Field 2 (comm) is parenthesised and may contain spaces; count after it.
    const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    return fields[19];
  } catch {
    return undefined;
  }
}

/** Parse a lock file: JSON `{pid, start}`, or a bare pid from older versions. */
function readOwner(file: string): LockOwner | null {
  let raw: string;
  try {
    raw = readFileSync(file, "utf8").trim();
  } catch {
    return null;
  }
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && "pid" in parsed) {
      const { pid, start } = parsed as { pid: unknown; start: unknown };
      if (Number.isInteger(pid) && (pid as number) > 0) {
        return { pid: pid as number, start: typeof start === "string" ? start : undefined };
      }
    }
  } catch {
    // Fall through to the bare-pid format.
  }
  const pid = Number.parseInt(raw, 10);
  return Number.isInteger(pid) && pid > 0 && String(pid) === raw ? { pid } : null;
}

function isAlive(owner: LockOwner): boolean {
  try {
    process.kill(owner.pid, 0);
  } catch (err) {
    // EPERM: the process exists but belongs to someone else.
    if (errorCode(err) !== "EPERM") {
      return false;
    }
  }
  if (owner.start !== undefined) {
    const current = processStartTime(owner.pid);
    if (current !== undefined && current !== owner.start) {
      // Same pid, different process: the owner died and the pid was reused.
      return false;
    }
  }
  return true;
}

function sameOwner(a: LockOwner | null, b: LockOwner | null): boolean {
  return a !== null && b !== null && a.pid === b.pid && a.start === b.start;
}

/**
 * Take `$WARDRUNE_HOME/wardrune.lock` so two wardrune processes cannot write
 * the same vault. The lock appears fully written (pid + start time are put in
 * a temp file, then hard-linked into place), so nobody ever sees a half-made
 * lock. A lock whose owner is gone is reclaimed by atomically renaming it
 * aside, so two processes cannot both reclaim it and delete each other's lock.
 * Throws `VaultLockedError` while a live process holds it. Returns an
 * idempotent release.
 */
export function acquireInstanceLock(): () => void {
  mkdirSync(getVaultDir(), { recursive: true, mode: 0o700 });
  const file = getLockPath();
  const unique = `${process.pid}.${crypto.randomBytes(4).toString("hex")}`;
  const me: LockOwner = { pid: process.pid, start: processStartTime(process.pid) };

  const tmp = `${file}.${unique}.tmp`;
  const fd = openSync(tmp, "wx", 0o600);
  try {
    writeSync(fd, `${JSON.stringify(me)}\n`);
  } finally {
    closeSync(fd);
  }

  try {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        linkSync(tmp, file);
      } catch (err) {
        if (errorCode(err) !== "EEXIST") {
          throw err;
        }
        reclaimIfStale(file, unique);
        continue;
      }

      let released = false;
      return () => {
        if (released) {
          return;
        }
        released = true;
        if (!sameOwner(readOwner(file), me)) {
          return;
        }
        try {
          unlinkSync(file);
        } catch {
          // Already gone; nothing to release.
        }
      };
    }
    throw new VaultLockedError(file);
  } finally {
    try {
      unlinkSync(tmp);
    } catch {
      // Best effort; the temp name is unique to this attempt.
    }
  }
}

/** Throw if the current lock is live; otherwise move it out of the way. */
function reclaimIfStale(file: string, unique: string): void {
  const seen = readOwner(file);
  if (seen !== null && isAlive(seen)) {
    throw new VaultLockedError(file);
  }

  const aside = `${file}.${unique}.stale`;
  try {
    renameSync(file, aside);
  } catch (err) {
    if (errorCode(err) === "ENOENT") {
      return; // Someone else already moved it; retry the link.
    }
    throw err;
  }

  // Between our read and the rename another process may have reclaimed the
  // stale lock and taken a fresh one. If so, put theirs back and back off.
  const moved = readOwner(aside);
  if (moved !== null && !sameOwner(moved, seen) && isAlive(moved)) {
    try {
      linkSync(aside, file);
    } catch {
      // A third process got in first; it now holds the lock.
    }
    unlinkSync(aside);
    throw new VaultLockedError(file);
  }
  unlinkSync(aside);
}
