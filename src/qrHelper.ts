import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { openKeyRelease, type KeyReleaseResult } from "./qrListener.js";
import {
  encodeBatch,
  encodeBatchOffer,
  encodeEntry,
  localAddresses,
  QrTransferError,
  type SendableEntry,
  sealBatch,
  sealPassword,
} from "./qrTransfer.js";

const HELPER = "Wardrune QR Display";

/** One entry rides in the QR; an array (Send all) goes over the TLS socket after the key. */
export async function sendToIPhone(
  entry: SendableEntry | readonly SendableEntry[],
  code: string,
  signal: AbortSignal,
  onDisplay: () => void,
  secret = false,
): Promise<KeyReleaseResult> {
  const app = [join(homedir(), "Applications"), "/Applications"]
    .map((path) => join(path, `${HELPER}.app`))
    .find((path) => existsSync(join(path, "Contents", "MacOS", HELPER)));
  if (!app) throw new QrTransferError("Install Wardrune QR Display.app to send entries to iPhone.");
  const addresses = localAddresses();
  if (!addresses.length) {
    throw new QrTransferError("Connect the Mac to the same Wi-Fi network as your iPhone.");
  }

  const list = Array.isArray(entry) ? (entry as readonly SendableEntry[]) : null;
  const batch = list ? encodeBatch(list) : null;
  const payload = list
    ? encodeBatchOffer(list.length)
    : encodeEntry(entry as SendableEntry, secret);
  try {
    const release = await openKeyRelease(
      code,
      signal,
      batch ? (key, token) => sealBatch(batch, key, token) : undefined,
    );
    batch?.fill(0);
    try {
      const qr = sealPassword(payload, release.contentKey, { ...release, addresses });
      payload.fill(0);
      return await showQR(app, qr, release.expiresAt, release.done, signal, onDisplay);
    } finally {
      release.close();
    }
  } finally {
    payload.fill(0);
    batch?.fill(0);
  }
}

async function showQR(
  app: string,
  qr: string,
  expiresAt: number,
  result: Promise<KeyReleaseResult>,
  signal: AbortSignal,
  onDisplay: () => void,
): Promise<KeyReleaseResult> {
  const directory = mkdtempSync(join(tmpdir(), "wardrune-qr-"));
  const cleanup = () => rmSync(directory, { recursive: true, force: true });
  signal.addEventListener("abort", cleanup, { once: true });
  process.once("exit", cleanup);

  try {
    signal.throwIfAborted();
    writeFileSync(join(directory, "response"), JSON.stringify({ qr, expiresAt }), {
      flag: "wx",
      mode: 0o600,
    });
    const launcher = spawn(
      "/usr/bin/open",
      ["-F", "-n", "-W", "-a", app, "--args", directory, String(process.pid)],
      { stdio: "ignore" },
    );
    const closed = new Promise<"closed">((resolve, reject) => {
      launcher.once("error", () =>
        reject(new QrTransferError("Could not open Wardrune QR Display.")),
      );
      launcher.once("close", (code) => {
        if (code === 0) resolve("closed");
        else reject(new QrTransferError("Could not open Wardrune QR Display."));
      });
    });
    onDisplay();
    return await Promise.race([result, closed]);
  } finally {
    signal.removeEventListener("abort", cleanup);
    process.removeListener("exit", cleanup);
    cleanup();
  }
}
