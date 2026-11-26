import { closeSync, mkdirSync, openSync, readFileSync, unlinkSync, writeSync } from "node:fs";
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

function readPid(file: string): number | null {
  try {
    const pid = Number.parseInt(readFileSync(file, "utf8").trim(), 10);
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM: the process exists but belongs to someone else.
    return errorCode(err) === "EPERM";
  }
}

/**
 * Take `$WARDRUNE_HOME/wardrune.lock` so two wardrune processes cannot write
 * the same vault. A lock left by a dead process is reclaimed. Throws
 * `VaultLockedError` while another live process holds it. Returns an
 * idempotent release.
 */
export function acquireInstanceLock(): () => void {
  mkdirSync(getVaultDir(), { recursive: true, mode: 0o700 });
  const file = getLockPath();

  for (let attempt = 0; attempt < 2; attempt += 1) {
    let fd: number;
    try {
      fd = openSync(file, "wx", 0o600);
    } catch (err) {
      if (errorCode(err) !== "EEXIST") {
        throw err;
      }
      const pid = readPid(file);
      if (pid !== null && isAlive(pid)) {
        throw new VaultLockedError();
      }
      try {
        unlinkSync(file);
      } catch (unlinkErr) {
        if (errorCode(unlinkErr) !== "ENOENT") {
          throw unlinkErr;
        }
      }
      continue;
    }

    try {
      writeSync(fd, `${process.pid}\n`);
    } finally {
      closeSync(fd);
    }

    let released = false;
    return () => {
      if (released) {
        return;
      }
      released = true;
      if (readPid(file) !== process.pid) {
        return;
      }
      try {
        unlinkSync(file);
      } catch {
        // Already gone; nothing to release.
      }
    };
  }

  throw new VaultLockedError();
}
