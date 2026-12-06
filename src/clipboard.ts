import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { createHash } from "node:crypto";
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
    { command: "xsel", args: ["--clipboard", "--input"] },
  ];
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

/** macOS pasteboard access for secrets; `changeCount` bumps on every pasteboard write. */
export type MacPasteboard = {
  /** Copy as Concealed + Transient, this Mac only; resolves to the new changeCount. */
  copyConcealed(text: string): Promise<number>;
  changeCount(): Promise<number>;
};

export type ClipboardWriteOptions = {
  platform?: NodeJS.Platform;
  spawn?: SpawnLike;
  /** Defaults to osascript on macOS; null turns it off. */
  pasteboard?: MacPasteboard | null;
  /** Reads the clipboard text before an auto-clear. Defaults to wl-paste/xclip/xsel on Linux; null turns it off. */
  readClipboard?: (() => Promise<string>) | null;
};

const LINUX_READERS: ClipboardCommand[] = [
  { command: "wl-paste", args: ["--no-newline"] },
  { command: "xclip", args: ["-selection", "clipboard", "-o"] },
  { command: "xsel", args: ["--clipboard", "--output"] },
];

function readFromProcess({ command, args }: ClipboardCommand): Promise<string> {
  return new Promise((resolve, reject) => {
    // A stuck reader (xclip waits on an unresponsive owner) must not hold up lock or quit.
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "ignore"], timeout: 1000 });
    let out = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      out += chunk;
    });
    child.once("error", reject);
    child.once("close", (code) =>
      code === 0 ? resolve(out) : reject(new ClipboardUnavailableError()),
    );
  });
}

async function readLinuxClipboard(): Promise<string> {
  for (const reader of LINUX_READERS) {
    try {
      return await readFromProcess(reader);
    } catch {}
  }
  throw new ClipboardUnavailableError();
}

function clipboardReader(options: ClipboardWriteOptions): (() => Promise<string>) | null {
  if (options.readClipboard !== undefined) return options.readClipboard;
  if (options.spawn || (options.platform ?? process.platform) !== "linux") return null;
  return readLinuxClipboard;
}

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

// Concealed/Transient are the nspasteboard.org markers clipboard managers (Maccy, Raycast,
// Alfred, Paste) skip; CurrentHostOnly keeps the item off Universal Clipboard.
const COPY_CONCEALED_JXA = `ObjC.import("AppKit");
const data = $.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
const text = $.NSString.alloc.initWithDataEncoding(data, $.NSUTF8StringEncoding);
const pb = $.NSPasteboard.generalPasteboard;
pb.prepareForNewContentsWithOptions($.NSPasteboardContentsCurrentHostOnly);
if (!pb.setStringForType(text, $.NSPasteboardTypeString)) throw new Error("copy failed");
pb.setStringForType($(""), $("org.nspasteboard.ConcealedType"));
pb.setStringForType($(""), $("org.nspasteboard.TransientType"));
String(pb.changeCount);`;

const CHANGE_COUNT_JXA = `ObjC.import("AppKit"); String($.NSPasteboard.generalPasteboard.changeCount);`;

/** Run a JXA script with `input` on stdin (secrets never go in argv); resolve to its integer output. */
function runJxa(script: string, input: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn("osascript", ["-l", "JavaScript", "-e", script], {
      stdio: ["pipe", "pipe", "ignore"],
    });
    let out = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      out += chunk;
    });
    child.once("error", reject);
    child.stdin.once("error", reject);
    child.once("close", (code) => {
      const count = Number.parseInt(out.trim(), 10);
      if (code === 0 && Number.isSafeInteger(count)) resolve(count);
      else reject(new ClipboardUnavailableError());
    });
    child.stdin.end(input);
  });
}

const osascriptPasteboard: MacPasteboard = {
  copyConcealed: (text) => runJxa(COPY_CONCEALED_JXA, text),
  changeCount: () => runJxa(CHANGE_COUNT_JXA, ""),
};

function macPasteboard(options: ClipboardWriteOptions): MacPasteboard | null {
  if (options.pasteboard !== undefined) return options.pasteboard;
  // ponytail: an injected spawn means a fake clipboard (tests); Windows gets no markers yet.
  if (options.spawn || (options.platform ?? process.platform) !== "darwin") return null;
  return osascriptPasteboard;
}

export type ClipboardCopyOptions = ClipboardWriteOptions & {
  delayMs?: number;
  onCleared?: () => void;
  onError?: () => void;
};

/** How long a copied secret stays in the paste buffer before we overwrite it. */
export const CLIPBOARD_CLEAR_DELAY_MS = 30_000;

let pendingClear: ReturnType<typeof setTimeout> | null = null;
let pendingWriteOptions: ClipboardWriteOptions = {};
/** macOS changeCount right after our secret copy; null when unknown. */
let pendingChangeCount: number | null = null;
/** Hash (never the secret) of what we copied, to tell on Linux whether it is still there. */
let pendingSecretHash: string | null = null;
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
  pendingWriteOptions = {
    platform: options.platform,
    spawn: options.spawn,
    pasteboard: options.pasteboard,
    readClipboard: options.readClipboard,
  };
  pendingClear = setTimeout(() => {
    pendingClear = null;
    void clearIfStillOurs(pendingWriteOptions).then(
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
  return clearIfStillOurs(writeOptions);
}

/**
 * Overwrite the clipboard unless macOS says it changed since our copy (the user copied
 * something else, so our secret is already gone). An unreadable changeCount still clears.
 */
async function clearIfStillOurs(options: ClipboardWriteOptions): Promise<boolean> {
  const expected = pendingChangeCount;
  const hash = pendingSecretHash;
  pendingChangeCount = null;
  pendingSecretHash = null;
  const mac = macPasteboard(options);
  if (mac && expected !== null) {
    const current = await mac.changeCount().catch(() => null);
    if (current !== null && current !== expected) return false;
  }
  const read = clipboardReader(options);
  if (read && hash !== null) {
    const current = await read().catch(() => null);
    if (current !== null && sha256(current) !== hash) return false;
  }
  await writeClipboard("", options);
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
      // Missing or failing (e.g. wl-copy installed but no Wayland session): try the next tool.
      lastError = err;
    }
  }

  if (lastError instanceof ClipboardUnavailableError) {
    throw lastError;
  }
  throw new ClipboardUnavailableError();
}

/**
 * Write a secret (on macOS: concealed from clipboard history and Universal Clipboard,
 * falling back to pbcopy), then overwrite the clipboard after a short delay.
 */
export async function copyToClipboard(
  text: string,
  options: ClipboardCopyOptions = {},
): Promise<void> {
  cancelScheduledClipboardClear();
  pendingChangeCount = null;
  pendingSecretHash = null;
  const mac = macPasteboard(options);
  const platform = options.platform ?? process.platform;
  const spawnFn: SpawnLike = options.spawn ?? (spawn as SpawnLike);
  try {
    if (mac) {
      pendingChangeCount = await mac.copyConcealed(text);
    } else if (platform === "linux") {
      // --sensitive (wl-clipboard 2.3+) adds x-kde-passwordManagerHint=secret, which
      // `wl-paste --watch` clipboard histories see as CLIPBOARD_STATE=sensitive and skip.
      await writeToProcess("wl-copy", ["--sensitive"], text, spawnFn);
    } else {
      throw new ClipboardUnavailableError();
    }
  } catch {
    // Older wl-copy, X11, or no concealed pasteboard: plain copy (history may keep it).
    await writeClipboard(text, { platform: options.platform, spawn: options.spawn });
  }
  if (platform === "linux") pendingSecretHash = sha256(text);
  scheduleClipboardClear(options);
}
