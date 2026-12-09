import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { asWebUrl } from "./sites.js";

export class OpenerUnavailableError extends Error {
  constructor() {
    super("could not open browser");
    this.name = "OpenerUnavailableError";
  }
}

export class UnsafeUrlError extends Error {
  constructor() {
    super("only http(s) links can be opened");
    this.name = "UnsafeUrlError";
  }
}

export type OpenSpawnLike = (
  command: string,
  args: readonly string[],
  options?: SpawnOptions,
) => Pick<ChildProcess, "once" | "unref">;

export function openerCommand(
  url: string,
  platform: NodeJS.Platform = process.platform,
): { command: string; args: string[] } {
  if (platform === "darwin") {
    return { command: "open", args: [url] };
  }
  if (platform === "win32") {
    // Avoids cmd.exe so the URL is never parsed as shell syntax.
    return { command: "rundll32", args: ["url.dll,FileProtocolHandler", url] };
  }
  return { command: "xdg-open", args: [url] };
}

/** Chrome-family incognito windows, tried in order before the default-browser opener. */
export function incognitoCommands(
  url: string,
  platform: NodeJS.Platform = process.platform,
): { command: string; args: string[] }[] {
  if (platform === "darwin") {
    return [{ command: "open", args: ["-na", "Google Chrome", "--args", "--incognito", url] }];
  }
  if (platform === "win32") {
    // ponytail: system-wide Chrome install only; per-user installs fall back to a normal window.
    const root = process.env.PROGRAMFILES ?? "C:\\Program Files";
    return [
      { command: `${root}\\Google\\Chrome\\Application\\chrome.exe`, args: ["--incognito", url] },
    ];
  }
  // ponytail: Chromium family only; Firefox users get a normal window via xdg-open.
  return ["google-chrome", "google-chrome-stable", "chromium", "brave"].map((command) => ({
    command,
    args: ["--incognito", url],
  }));
}

export type OpenUrlOptions = {
  platform?: NodeJS.Platform;
  spawn?: OpenSpawnLike;
  /** Try a Chrome-family incognito window first (hidden vault, TIM-197). */
  incognito?: boolean;
};

/** Resolves true once the command starts, or (untilExit) once it exits 0. */
function launch(
  spawnFn: OpenSpawnLike,
  { command, args }: { command: string; args: string[] },
  untilExit: boolean,
): Promise<boolean> {
  return new Promise((resolve) => {
    let child: ReturnType<OpenSpawnLike>;
    try {
      child = spawnFn(command, args, { detached: true, stdio: "ignore" });
    } catch {
      resolve(false);
      return;
    }
    child.once("error", () => resolve(false));
    child.once("spawn", () => {
      child.unref();
      if (!untilExit) resolve(true);
    });
    if (untilExit) child.once("exit", (code) => resolve(code === 0));
  });
}

/**
 * Open an http(s) URL in the system browser, or with `incognito` in a Chrome
 * incognito window, falling back to the system browser when Chrome is missing.
 * Resolves once a browser starts.
 */
export async function openUrl(url: string, options: OpenUrlOptions = {}): Promise<void> {
  const safe = asWebUrl(url);
  if (!safe) {
    throw new UnsafeUrlError();
  }
  const spawnFn: OpenSpawnLike = options.spawn ?? (spawn as OpenSpawnLike);
  const platform = options.platform ?? process.platform;
  // macOS `open` always starts; only its exit code says whether Chrome exists.
  for (const command of options.incognito ? incognitoCommands(safe, platform) : []) {
    if (await launch(spawnFn, command, platform === "darwin")) return;
  }
  if (!(await launch(spawnFn, openerCommand(safe, platform), false))) {
    throw new OpenerUnavailableError();
  }
}
