import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import type { VaultEntry } from "./types.js";

export class ClipboardUnavailableError extends Error {
  constructor() {
    super("clipboard unavailable");
    this.name = "ClipboardUnavailableError";
  }
}

export type SecretCopy = {
  label: "password" | "key" | "note";
  value: string;
};

export type SpawnLike = (
  command: string,
  args: readonly string[],
  options?: SpawnOptions,
) => Pick<ChildProcess, "stdin" | "once">;

/** Entries that carry a secret. Bookmarks copy one link at a time instead. */
export type SecretEntry = Exclude<VaultEntry, { type: "bookmark" }>;

export function secretFor(entry: SecretEntry): SecretCopy {
  if (entry.type === "password") {
    return { label: "password", value: entry.password };
  }
  if (entry.type === "apiKey") {
    return { label: "key", value: entry.key };
  }
  return { label: "note", value: entry.body };
}

type ClipboardCommand = {
  command: string;
  args: string[];
};

export function clipboardCommands(
  platform: NodeJS.Platform = process.platform,
): ClipboardCommand[] {
  if (platform === "darwin") {
    return [{ command: "pbcopy", args: [] }];
  }
  if (platform === "win32") {
    return [{ command: "clip", args: [] }];
  }
  return [
    { command: "wl-copy", args: [] },
    { command: "xclip", args: ["-selection", "clipboard"] },
  ];
}

function isNotFound(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code: unknown }).code === "ENOENT"
  );
}

function writeToProcess(
  command: string,
  args: readonly string[],
  text: string,
  spawnFn: SpawnLike,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawnFn(command, args, {
      stdio: ["pipe", "ignore", "ignore"],
    });
    if (!child.stdin) {
      reject(new ClipboardUnavailableError());
      return;
    }

    let settled = false;
    const fail = (err: unknown) => {
      if (settled) {
        return;
      }
      settled = true;
      reject(err);
    };

    child.once("error", fail);
    child.once("close", (code) => {
      if (settled) {
        return;
      }
      settled = true;
      if (code === 0) {
        resolve();
      } else {
        reject(new ClipboardUnavailableError());
      }
    });
    child.stdin.once("error", fail);
    child.stdin.end(text);
  });
}

export type ClipboardWriteOptions = {
  platform?: NodeJS.Platform;
  spawn?: SpawnLike;
};

export type ClipboardCopyOptions = ClipboardWriteOptions & {
  delayMs?: number;
  onCleared?: () => void;
  onError?: () => void;
};

/** How long a copied secret stays in the paste buffer before we overwrite it. */
export const CLIPBOARD_CLEAR_DELAY_MS = 30_000;

let pendingClear: ReturnType<typeof setTimeout> | null = null;
let pendingWriteOptions: ClipboardWriteOptions = {};
let clearSeq = 0;

export function cancelScheduledClipboardClear(): void {
  if (pendingClear !== null) {
    clearTimeout(pendingClear);
    pendingClear = null;
  }
}

export function scheduleClipboardClear(options: ClipboardCopyOptions = {}): void {
  cancelScheduledClipboardClear();
  const seq = ++clearSeq;
  const delayMs = options.delayMs ?? CLIPBOARD_CLEAR_DELAY_MS;
  pendingWriteOptions = { platform: options.platform, spawn: options.spawn };
  pendingClear = setTimeout(() => {
    pendingClear = null;
    void writeClipboard("", {
      platform: options.platform,
      spawn: options.spawn,
    }).then(
      () => {
        if (seq === clearSeq) {
          options.onCleared?.();
        }
      },
      () => {
        if (seq === clearSeq) {
          options.onError?.();
        }
      },
    );
  }, delayMs);
}

/**
 * Overwrite the clipboard now if a copied secret is still waiting for its
 * scheduled clear (lock, idle lock, quit). Leaves an untouched clipboard alone.
 * Resolves true when a clear was written.
 */
export async function clearClipboardNow(options?: ClipboardWriteOptions): Promise<boolean> {
  if (pendingClear === null) {
    return false;
  }
  const writeOptions = options ?? pendingWriteOptions;
  cancelScheduledClipboardClear();
  // Invalidate the scheduled clear's callbacks; nobody should hear about it.
  clearSeq += 1;
  await writeClipboard("", writeOptions);
  return true;
}

export async function writeClipboard(
  text: string,
  options: ClipboardWriteOptions = {},
): Promise<void> {
  const spawnFn: SpawnLike = options.spawn ?? (spawn as SpawnLike);
  const candidates = clipboardCommands(options.platform ?? process.platform);
  let lastError: unknown;

  for (const { command, args } of candidates) {
    try {
      await writeToProcess(command, args, text, spawnFn);
      return;
    } catch (err) {
      lastError = err;
      if (isNotFound(err) && candidates.length > 1) {
        continue;
      }
      break;
    }
  }

  if (lastError instanceof ClipboardUnavailableError) {
    throw lastError;
  }
  throw new ClipboardUnavailableError();
}

/** Write a secret, then overwrite the clipboard after a short delay. */
export async function copyToClipboard(
  text: string,
  options: ClipboardCopyOptions = {},
): Promise<void> {
  cancelScheduledClipboardClear();
  await writeClipboard(text, {
    platform: options.platform,
    spawn: options.spawn,
  });
  scheduleClipboardClear(options);
}
