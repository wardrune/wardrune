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

export type OpenUrlOptions = {
  platform?: NodeJS.Platform;
  spawn?: OpenSpawnLike;
};

/** Hand an http(s) URL to the system browser. Resolves once the opener starts. */
export function openUrl(url: string, options: OpenUrlOptions = {}): Promise<void> {
  const safe = asWebUrl(url);
  if (!safe) {
    return Promise.reject(new UnsafeUrlError());
  }
  const spawnFn: OpenSpawnLike = options.spawn ?? (spawn as OpenSpawnLike);
  const { command, args } = openerCommand(safe, options.platform ?? process.platform);
  return new Promise((resolve, reject) => {
    let child: ReturnType<OpenSpawnLike>;
    try {
      child = spawnFn(command, args, { detached: true, stdio: "ignore" });
    } catch {
      reject(new OpenerUnavailableError());
      return;
    }
    child.once("error", () => reject(new OpenerUnavailableError()));
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}
