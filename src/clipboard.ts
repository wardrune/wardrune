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

export function secretFor(entry: VaultEntry): SecretCopy {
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

export async function writeClipboard(
  text: string,
  options: {
    platform?: NodeJS.Platform;
    spawn?: SpawnLike;
  } = {},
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
