#!/usr/bin/env node
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  askTui,
  type FillReply,
  getFillSocketPath,
  MAX_REQUEST_BYTES,
  parseFillRequest,
} from "./fillSocket.js";
import { getVaultDir } from "./vault.js";

/**
 * Chrome native messaging host for browser fill. Chrome starts it once per
 * request. It has no key and never opens the vault: it relays one request to
 * the running TUI's socket and passes the reply back. Never logs bodies.
 */

export const HOST_NAME = "com.wardrune.fill";
/** Id of `extension/` (from the `key` in its manifest). Only this extension may start the host. */
export const EXTENSION_ID = "cfnelpioilajkdodggejgljdjfcncopl";
export const EXTENSION_ORIGIN = `chrome-extension://${EXTENSION_ID}/`;

export class BrowserFillUnsupportedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BrowserFillUnsupportedError";
  }
}

/** Native messaging frame: 4-byte little-endian length, then UTF-8 JSON. */
export function encodeMessage(body: unknown): Buffer {
  const json = Buffer.from(JSON.stringify(body), "utf8");
  const head = Buffer.alloc(4);
  head.writeUInt32LE(json.length);
  return Buffer.concat([head, json]);
}

/** Read one frame. Rejects on EOF or a frame over MAX_REQUEST_BYTES. */
export function readMessage(stream: NodeJS.ReadableStream): Promise<string> {
  return new Promise((resolve, reject) => {
    let buffered = Buffer.alloc(0);
    const done = (fn: () => void) => {
      stream.off("data", onData);
      stream.off("end", onEnd);
      fn();
    };
    const onData = (chunk: Buffer) => {
      buffered = Buffer.concat([buffered, chunk]);
      if (buffered.length < 4) return;
      const size = buffered.readUInt32LE(0);
      if (size > MAX_REQUEST_BYTES) {
        done(() => reject(new Error("message too large")));
      } else if (buffered.length >= 4 + size) {
        done(() => resolve(buffered.subarray(4, 4 + size).toString("utf8")));
      }
    };
    const onEnd = () => done(() => reject(new Error("no message")));
    stream.on("data", onData);
    stream.on("end", onEnd);
  });
}

/** Send one request to the TUI. No TUI (or it hung up) is `not-running`. */
export async function relay(message: string, socketPath = getFillSocketPath()): Promise<FillReply> {
  const origin = parseFillRequest(message);
  if (origin === null) return { ok: false, reason: "no-match" };
  const reply = await askTui({ v: 1, type: "fill", origin }, socketPath);
  return (reply as FillReply | null) ?? { ok: false, reason: "not-running" };
}

/** Chromium-family profile dirs (Chrome, Chromium, Brave); each has its own NativeMessagingHosts. */
const BROWSER_DIRS: Partial<Record<NodeJS.Platform, string[]>> = {
  darwin: ["Google/Chrome", "Chromium", "BraveSoftware/Brave-Browser"].map(
    (dir) => `Library/Application Support/${dir}`,
  ),
  linux: [".config/google-chrome", ".config/chromium", ".config/BraveSoftware/Brave-Browser"],
};

/** Host manifest path for every supported browser, Chrome first. */
export function manifestPaths(platform: NodeJS.Platform = process.platform): string[] {
  const dirs = BROWSER_DIRS[platform];
  // ponytail: Windows registers hosts in the registry; add when someone fills from Windows.
  if (!dirs) {
    throw new BrowserFillUnsupportedError(
      `Browser fill doesn't work on ${platform === "win32" ? "Windows" : platform} yet`,
    );
  }
  return dirs.map((dir) => path.join(homedir(), dir, "NativeMessagingHosts", `${HOST_NAME}.json`));
}

/** True once `wardrune browser install` has run; the TUI opens its socket only then. */
export function browserFillInstalled(): boolean {
  try {
    return manifestPaths().some((file) => existsSync(file));
  } catch {
    return false;
  }
}

/**
 * Homebrew's versioned `<prefix>/Cellar/<name>/<version>/…` as its
 * `<prefix>/opt/<name>/…` symlink, which `brew upgrade` repoints, so pinned
 * paths keep working after an upgrade. Anything else is returned unchanged.
 */
export function stablePath(file: string, exists: (file: string) => boolean = existsSync): string {
  const match = /^(.*?)\/Cellar\/([^/]+)\/[^/]+\/(.*)$/.exec(file);
  if (!match) return file;
  const opt = `${match[1]}/opt/${match[2]}/${match[3]}`;
  return exists(opt) ? opt : file;
}

/**
 * Where `install` copies the extension for Load unpacked. Chrome remembers the
 * real path of an unpacked extension (symlinks resolved), so the folder shipped
 * next to `dist/` would vanish on `brew upgrade`; the vault dir does not move.
 */
export function extensionDir(): string {
  return path.join(path.resolve(getVaultDir()), "extension");
}

const shellQuote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

/**
 * Write the host manifest (only our extension id allowed) for each installed
 * Chromium-family browser, and a wrapper that pins node, this host script and
 * WARDRUNE_HOME, since the browser starts the host without the user's shell
 * env. Homebrew Cellar paths are pinned through their `opt` symlink so the
 * wrapper survives `brew upgrade` of wardrune or node. Also copies the shipped
 * extension to `extensionDir()`. Returns the manifest paths.
 */
export function installBrowserFill(
  hostScript = stablePath(fileURLToPath(import.meta.url)),
  nodePath = stablePath(process.execPath),
  shippedExtension = fileURLToPath(new URL("../extension", import.meta.url)),
): string[] {
  if (!hostScript.endsWith(".js")) {
    throw new BrowserFillUnsupportedError(
      "Run `npm run build` and install from the built wardrune",
    );
  }
  const candidates = manifestPaths();
  // Browsers that have a profile here; Chrome when none does yet.
  const installed = candidates.filter((file) => existsSync(path.dirname(path.dirname(file))));
  const files = installed.length > 0 ? installed : candidates.slice(0, 1);
  const vaultDir = path.resolve(getVaultDir());
  mkdirSync(vaultDir, { recursive: true, mode: 0o700 });
  const wrapper = path.join(vaultDir, "native-host.sh");
  writeFileSync(
    wrapper,
    `#!/bin/sh\nWARDRUNE_HOME=${shellQuote(vaultDir)} exec ${shellQuote(nodePath)} ${shellQuote(hostScript)} "$@"\n`,
    { mode: 0o700 },
  );
  rmSync(extensionDir(), { force: true, recursive: true });
  cpSync(shippedExtension, extensionDir(), { recursive: true });
  const manifest = {
    name: HOST_NAME,
    description: "Wardrune browser fill",
    path: wrapper,
    type: "stdio",
    allowed_origins: [EXTENSION_ORIGIN],
  };
  for (const file of files) {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 });
  }
  return files;
}

export function uninstallBrowserFill(): void {
  for (const file of manifestPaths()) rmSync(file, { force: true });
  rmSync(path.join(getVaultDir(), "native-host.sh"), { force: true });
  rmSync(extensionDir(), { force: true, recursive: true });
}

/** Chrome passes the caller's origin as the first argument; anything else exits. */
export async function runHost(
  argv: readonly string[],
  input: NodeJS.ReadableStream,
  output: NodeJS.WritableStream,
): Promise<void> {
  if (argv[0] !== EXTENSION_ORIGIN) return;
  let message: string;
  try {
    message = await readMessage(input);
  } catch {
    return;
  }
  const reply = await relay(message);
  await new Promise<void>((resolve) => {
    output.write(encodeMessage(reply), () => resolve());
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void runHost(process.argv.slice(2), process.stdin, process.stdout).finally(() => process.exit(0));
}
