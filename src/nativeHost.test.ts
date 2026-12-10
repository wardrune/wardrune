import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FillBroker, startFillServer } from "./fillSocket.js";
import {
  EXTENSION_ORIGIN,
  browserFillInstalled,
  encodeMessage,
  extensionDir,
  installBrowserFill,
  manifestPaths,
  readMessage,
  relay,
  runHost,
  stablePath,
  uninstallBrowserFill,
} from "./nativeHost.js";
import type { VaultEntry } from "./types.js";

const entries: VaultEntry[] = [
  {
    type: "password",
    name: "GitHub",
    username: "me",
    password: "hunter2",
    url: "https://github.com",
    id: "gh",
    createdAt: "2026-01-01T00:00:00.000Z",
  },
];
const request = { v: 1, type: "fill", origin: "https://github.com/login" };

let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "wr-host-"));
  vi.stubEnv("WARDRUNE_HOME", join(home, "vault"));
  vi.stubEnv("HOME", home);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(home, { force: true, recursive: true });
});

describe("framing", () => {
  it("round-trips a message split across chunks", async () => {
    const stream = new PassThrough();
    const frame = encodeMessage(request);
    const read = readMessage(stream);
    stream.write(frame.subarray(0, 3));
    stream.write(frame.subarray(3));
    expect(JSON.parse(await read)).toEqual(request);
  });

  it("rejects oversized frames and EOF", async () => {
    const big = new PassThrough();
    const tooBig = readMessage(big);
    big.write(encodeMessage({ origin: "x".repeat(5000) }));
    await expect(tooBig).rejects.toThrow();
    const empty = new PassThrough();
    const eof = readMessage(empty);
    empty.end();
    await expect(eof).rejects.toThrow();
  });
});

describe("relay", () => {
  it("is not-running without a TUI and rejects malformed requests", async () => {
    expect(await relay(JSON.stringify(request))).toEqual({ ok: false, reason: "not-running" });
    expect(await relay('{"v":1,"type":"list"}')).toEqual({ ok: false, reason: "no-match" });
  });

  it("runs end to end only for the pinned extension", async () => {
    const broker = new FillBroker(() => entries);
    const close = await startFillServer(broker);
    try {
      const output = new PassThrough();
      const input = new PassThrough();
      const done = runHost([EXTENSION_ORIGIN], input, output);
      input.write(encodeMessage(request));
      await vi.waitFor(() => expect(broker.getPending()).not.toBeNull());
      broker.getPending()?.answer("gh");
      await done;
      expect(JSON.parse(await readMessage(output))).toEqual({
        ok: true,
        username: "me",
        password: "hunter2",
      });

      const other = new PassThrough();
      await runHost(["chrome-extension://someoneelse/"], new PassThrough(), other);
      other.end();
      expect(other.read()).toBeNull();
      expect(broker.getPending()).toBeNull();
    } finally {
      await close();
    }
  });
});

describe("install", () => {
  it("writes a manifest that allows only our extension, and removes it", () => {
    expect(browserFillInstalled()).toBe(false);
    const [chrome, ...others] = manifestPaths();
    expect(installBrowserFill("/opt/wardrune/dist/nativeHost.js", "/usr/bin/node")).toEqual([
      chrome,
    ]);
    expect(chrome.startsWith(home)).toBe(true);
    expect(others.some((file) => existsSync(file))).toBe(false);
    const manifest = JSON.parse(readFileSync(chrome, "utf8"));
    expect(manifest.allowed_origins).toEqual([EXTENSION_ORIGIN]);
    expect(manifest.type).toBe("stdio");
    expect(statSync(manifest.path).mode & 0o777).toBe(0o700);
    expect(readFileSync(manifest.path, "utf8")).toContain(
      "exec '/usr/bin/node' '/opt/wardrune/dist/nativeHost.js' \"$@\"",
    );
    expect(readFileSync(join(extensionDir(), "manifest.json"), "utf8")).toContain('"key"');
    expect(extensionDir().startsWith(join(home, "vault"))).toBe(true);
    expect(browserFillInstalled()).toBe(true);
    uninstallBrowserFill();
    expect(browserFillInstalled()).toBe(false);
    expect(existsSync(extensionDir())).toBe(false);
  });

  it("installs into every browser that has a profile, not only Chrome", () => {
    const [chrome, chromium, brave] = manifestPaths();
    mkdirSync(join(chromium, "../.."), { recursive: true });
    mkdirSync(join(brave, "../.."), { recursive: true });
    expect(installBrowserFill("/opt/wardrune/dist/nativeHost.js")).toEqual([chromium, brave]);
    expect(existsSync(chrome)).toBe(false);
    uninstallBrowserFill();
    expect(existsSync(chromium) || existsSync(brave)).toBe(false);
  });

  it("says browser fill doesn't work on Windows", () => {
    expect(() => manifestPaths("win32")).toThrow("Browser fill doesn't work on Windows yet");
  });

  it("refuses to install from TypeScript sources", () => {
    expect(() => installBrowserFill("/src/nativeHost.ts")).toThrow(/npm run build/);
  });
});

describe("stablePath", () => {
  const optHost = "/opt/homebrew/opt/wardrune/libexec/lib/node_modules/wardrune/dist/nativeHost.js";
  it("maps a Homebrew Cellar path to its opt symlink", () => {
    const exists = (file: string) => file === optHost;
    expect(
      stablePath(
        "/opt/homebrew/Cellar/wardrune/1.0.0/libexec/lib/node_modules/wardrune/dist/nativeHost.js",
        exists,
      ),
    ).toBe(optHost);
    expect(
      stablePath(
        "/opt/homebrew/Cellar/node/22.11.0/bin/node",
        (f) => f === "/opt/homebrew/opt/node/bin/node",
      ),
    ).toBe("/opt/homebrew/opt/node/bin/node");
  });
  it("keeps paths that are not in a Cellar, or whose opt link is missing", () => {
    expect(stablePath("/usr/local/lib/node_modules/wardrune/dist/nativeHost.js", () => true)).toBe(
      "/usr/local/lib/node_modules/wardrune/dist/nativeHost.js",
    );
    expect(stablePath("/opt/homebrew/Cellar/node/22.11.0/bin/node", () => false)).toBe(
      "/opt/homebrew/Cellar/node/22.11.0/bin/node",
    );
  });
});
