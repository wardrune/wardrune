import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import {
  OpenerUnavailableError,
  UnsafeUrlError,
  openUrl,
  openerCommand,
  type OpenSpawnLike,
} from "./opener.js";

function fakeSpawn(event: "spawn" | "error") {
  const calls: { command: string; args: readonly string[] }[] = [];
  const unref = vi.fn();
  const spawn: OpenSpawnLike = (command, args) => {
    calls.push({ command, args });
    const child = Object.assign(new EventEmitter(), { unref });
    setImmediate(() => child.emit(event, new Error("x")));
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

  it("spawns detached and unrefs once started", async () => {
    const fake = fakeSpawn("spawn");
    await openUrl("https://www.tiktok.com/@a", { platform: "linux", spawn: fake.spawn });
    expect(fake.calls).toEqual([{ command: "xdg-open", args: ["https://www.tiktok.com/@a"] }]);
    expect(fake.unref).toHaveBeenCalled();
  });

  it("maps a missing opener to OpenerUnavailableError", async () => {
    const fake = fakeSpawn("error");
    await expect(openUrl("https://a.b", { spawn: fake.spawn })).rejects.toBeInstanceOf(
      OpenerUnavailableError,
    );
  });

  it("refuses non-http(s) URLs without spawning", async () => {
    const fake = fakeSpawn("spawn");
    for (const url of ["javascript:alert(1)", "file:///etc/passwd", "@handle"]) {
      await expect(openUrl(url, { spawn: fake.spawn })).rejects.toBeInstanceOf(UnsafeUrlError);
    }
    expect(fake.calls).toHaveLength(0);
  });
});
