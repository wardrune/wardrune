import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import {
  OpenerUnavailableError,
  UnsafeUrlError,
  incognitoCommands,
  openUrl,
  openerCommand,
  type OpenSpawnLike,
} from "./opener.js";

type Outcome = "spawn" | "error" | { exit: number };

/** `outcome(command)` decides what each spawned child does. */
function fakeSpawn(outcome: (command: string) => Outcome) {
  const calls: { command: string; args: readonly string[] }[] = [];
  const unref = vi.fn();
  const spawn: OpenSpawnLike = (command, args) => {
    calls.push({ command, args });
    const child = Object.assign(new EventEmitter(), { unref });
    const o = outcome(command);
    setImmediate(() => {
      if (o === "error") {
        child.emit("error", new Error("ENOENT"));
        return;
      }
      child.emit("spawn");
      if (o !== "spawn") child.emit("exit", o.exit);
    });
    return child as unknown as ReturnType<OpenSpawnLike>;
  };
  return { spawn, calls, unref };
}

describe("opener", () => {
  it("picks the system opener per platform", () => {
    expect(openerCommand("https://a.b/", "linux")).toEqual({
      command: "xdg-open",
      args: ["https://a.b/"],
    });
    expect(openerCommand("https://a.b/", "darwin").command).toBe("open");
    expect(openerCommand("https://a.b/?x=1&y=2", "win32")).toEqual({
      command: "rundll32",
      args: ["url.dll,FileProtocolHandler", "https://a.b/?x=1&y=2"],
    });
  });

  it("builds a Chrome incognito command per platform", () => {
    expect(incognitoCommands("https://a.b/", "darwin")).toEqual([
      { command: "open", args: ["-na", "Google Chrome", "--args", "--incognito", "https://a.b/"] },
    ]);
    expect(incognitoCommands("https://a.b/", "linux").map((c) => c.command)).toEqual([
      "google-chrome",
      "google-chrome-stable",
      "chromium",
      "brave",
    ]);
    const [win] = incognitoCommands("https://a.b/", "win32");
    expect(win.command).toMatch(/Google\\Chrome\\Application\\chrome\.exe$/);
    expect(win.args).toEqual(["--incognito", "https://a.b/"]);
  });

  it("opens incognito Chrome and unrefs once started", async () => {
    const fake = fakeSpawn(() => "spawn");
    await openUrl("https://www.tiktok.com/@a", {
      platform: "linux",
      spawn: fake.spawn,
      incognito: true,
    });
    expect(fake.calls).toEqual([
      { command: "google-chrome", args: ["--incognito", "https://www.tiktok.com/@a"] },
    ]);
    expect(fake.unref).toHaveBeenCalled();
  });

  it("uses Chromium incognito when Chrome is missing", async () => {
    const fake = fakeSpawn((c) => (c.startsWith("google-chrome") ? "error" : "spawn"));
    await openUrl("https://a.b/", { platform: "linux", spawn: fake.spawn, incognito: true });
    expect(fake.calls.at(-1)).toEqual({
      command: "chromium",
      args: ["--incognito", "https://a.b/"],
    });
  });

  it("falls back to the system opener when no Chromium-family browser exists", async () => {
    const fake = fakeSpawn((c) => (c === "xdg-open" ? "spawn" : "error"));
    await openUrl("https://a.b/", { platform: "linux", spawn: fake.spawn, incognito: true });
    expect(fake.calls.map((c) => c.command)).toEqual([
      "google-chrome",
      "google-chrome-stable",
      "chromium",
      "brave",
      "xdg-open",
    ]);
  });

  it("on macOS waits for open's exit code before falling back", async () => {
    const ok = fakeSpawn(() => ({ exit: 0 }));
    await openUrl("https://a.b/", { platform: "darwin", spawn: ok.spawn, incognito: true });
    expect(ok.calls).toHaveLength(1);

    const noChrome = fakeSpawn((c) => (c === "open" ? { exit: 1 } : "spawn"));
    await openUrl("https://a.b/", { platform: "darwin", spawn: noChrome.spawn, incognito: true });
    expect(noChrome.calls.map((c) => c.args[0])).toEqual(["-na", "https://a.b/"]);
  });

  it("opens the system browser directly without incognito", async () => {
    const fake = fakeSpawn(() => ({ exit: 0 }));
    await openUrl("https://a.b/", { platform: "darwin", spawn: fake.spawn });
    expect(fake.calls).toEqual([{ command: "open", args: ["https://a.b/"] }]);
  });

  it("maps a missing opener to OpenerUnavailableError", async () => {
    const fake = fakeSpawn(() => "error");
    await expect(openUrl("https://a.b", { spawn: fake.spawn })).rejects.toBeInstanceOf(
      OpenerUnavailableError,
    );
  });

  it("refuses non-http(s) URLs without spawning", async () => {
    const fake = fakeSpawn(() => "spawn");
    for (const url of ["javascript:alert(1)", "file:///etc/passwd", "@handle"]) {
      await expect(openUrl(url, { spawn: fake.spawn })).rejects.toBeInstanceOf(UnsafeUrlError);
    }
    expect(fake.calls).toHaveLength(0);
  });
});
