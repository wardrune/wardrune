import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ClipboardUnavailableError,
  clipboardCommands,
  secretFor,
  writeClipboard,
  type SpawnLike,
} from "./clipboard.js";
import type { VaultEntry } from "./types.js";

type PasswordEntry = Extract<VaultEntry, { type: "password" }>;

function passwordEntry(overrides: Partial<Omit<PasswordEntry, "type">> = {}): PasswordEntry {
  return {
    id: "1",
    createdAt: "2026-01-01T00:00:00.000Z",
    type: "password",
    name: "mail",
    username: "ada",
    password: "hunter2",
    url: "https://mail.example",
    ...overrides,
  };
}

type SpawnCall = {
  command: string;
  args: readonly string[];
};

function mockSpawn(options: {
  writes: string[];
  calls: SpawnCall[];
  failCommands?: Record<string, NodeJS.ErrnoException | number>;
}): SpawnLike {
  return (command, args) => {
    options.calls.push({ command, args });
    const child = new EventEmitter() as EventEmitter & {
      stdin: Writable;
    };
    const failure = options.failCommands?.[command];

    if (failure && typeof failure === "object") {
      child.stdin = new Writable({
        write(_chunk, _encoding, callback) {
          callback();
        },
      });
      queueMicrotask(() => {
        child.emit("error", failure);
      });
      return child as unknown as ReturnType<SpawnLike>;
    }

    child.stdin = new Writable({
      write(chunk, _encoding, callback) {
        options.writes.push(Buffer.from(chunk).toString("utf8"));
        callback();
      },
    });

    child.stdin.on("finish", () => {
      queueMicrotask(() => {
        child.emit("close", typeof failure === "number" ? failure : 0);
      });
    });

    return child as unknown as ReturnType<SpawnLike>;
  };
}

describe("secretFor", () => {
  it("copies the password from a password entry", () => {
    expect(secretFor(passwordEntry())).toEqual({
      label: "password",
      value: "hunter2",
    });
  });

  it("copies the key from an api key entry", () => {
    expect(
      secretFor({
        id: "2",
        createdAt: "2026-01-01T00:00:00.000Z",
        type: "apiKey",
        name: "openai",
        key: "sk-test",
        url: "",
      }),
    ).toEqual({ label: "key", value: "sk-test" });
  });

  it("copies the body from a note entry", () => {
    expect(
      secretFor({
        id: "3",
        createdAt: "2026-01-01T00:00:00.000Z",
        type: "note",
        name: "pin",
        body: "1234",
      }),
    ).toEqual({ label: "note", value: "1234" });
  });
});

describe("clipboardCommands", () => {
  it("uses pbcopy on macOS and clip on Windows", () => {
    expect(clipboardCommands("darwin")).toEqual([{ command: "pbcopy", args: [] }]);
    expect(clipboardCommands("win32")).toEqual([{ command: "clip", args: [] }]);
  });

  it("prefers wl-copy then xclip on Linux", () => {
    expect(clipboardCommands("linux")).toEqual([
      { command: "wl-copy", args: [] },
      { command: "xclip", args: ["-selection", "clipboard"] },
    ]);
  });
});

describe("writeClipboard", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("writes the payload to stdin and never as argv", async () => {
    const writes: string[] = [];
    const calls: SpawnCall[] = [];
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const debug = vi.spyOn(console, "debug").mockImplementation(() => {});

    await writeClipboard("super-secret", {
      platform: "darwin",
      spawn: mockSpawn({ writes, calls }),
    });

    expect(calls).toEqual([{ command: "pbcopy", args: [] }]);
    expect(writes.join("")).toBe("super-secret");
    expect(JSON.stringify(calls)).not.toContain("super-secret");
    expect(log).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    expect(info).not.toHaveBeenCalled();
    expect(debug).not.toHaveBeenCalled();
  });

  it("falls back from wl-copy to xclip when the first command is missing", async () => {
    const writes: string[] = [];
    const calls: SpawnCall[] = [];
    const missing = Object.assign(new Error("not found"), { code: "ENOENT" });

    await writeClipboard("token", {
      platform: "linux",
      spawn: mockSpawn({
        writes,
        calls,
        failCommands: { "wl-copy": missing },
      }),
    });

    expect(calls.map((call) => call.command)).toEqual(["wl-copy", "xclip"]);
    expect(calls[1]?.args).toEqual(["-selection", "clipboard"]);
    expect(writes.join("")).toBe("token");
  });

  it("throws ClipboardUnavailableError when no clipboard command works", async () => {
    const missing = Object.assign(new Error("not found"), { code: "ENOENT" });

    await expect(
      writeClipboard("token", {
        platform: "darwin",
        spawn: mockSpawn({
          writes: [],
          calls: [],
          failCommands: { pbcopy: missing },
        }),
      }),
    ).rejects.toBeInstanceOf(ClipboardUnavailableError);
  });

  it("throws ClipboardUnavailableError on a non-zero exit", async () => {
    await expect(
      writeClipboard("token", {
        platform: "darwin",
        spawn: mockSpawn({
          writes: [],
          calls: [],
          failCommands: { pbcopy: 1 },
        }),
      }),
    ).rejects.toBeInstanceOf(ClipboardUnavailableError);
  });

  it("pipes the payload through a real process stdin", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "wardrune-clip-"));
    const dest = path.join(dir, "clipboard.txt");
    try {
      await writeClipboard("real-secret-value", {
        platform: "darwin",
        spawn: (_command, _args, options) =>
          spawn("tee", [dest], {
            ...options,
            stdio: ["pipe", "ignore", "ignore"],
          }),
      });
      expect(await readFile(dest, "utf8")).toBe("real-secret-value");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
