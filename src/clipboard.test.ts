import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CLIPBOARD_CLEAR_DELAY_MS,
  ClipboardUnavailableError,
  cancelScheduledClipboardClear,
  clearClipboardNow,
  clipboardCommands,
  copyToClipboard,
  type MacPasteboard,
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

  it("prefers wl-copy then xclip then xsel on Linux", () => {
    expect(clipboardCommands("linux")).toEqual([
      { command: "wl-copy", args: [] },
      { command: "xclip", args: ["-selection", "clipboard"] },
      { command: "xsel", args: ["--clipboard", "--input"] },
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

  it("falls back from wl-copy to xclip when wl-copy fails outside Wayland", async () => {
    const writes: string[] = [];
    const calls: SpawnCall[] = [];
    await writeClipboard("token", {
      platform: "linux",
      spawn: mockSpawn({ writes, calls, failCommands: { "wl-copy": 1 } }),
    });
    expect(calls.map((call) => call.command)).toEqual(["wl-copy", "xclip"]);
    expect(writes.at(-1)).toBe("token");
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

describe("copyToClipboard", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cancelScheduledClipboardClear();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("writes the secret then overwrites the clipboard after the delay", async () => {
    const writes: string[] = [];
    const calls: SpawnCall[] = [];
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const debug = vi.spyOn(console, "debug").mockImplementation(() => {});
    const onCleared = vi.fn();

    await copyToClipboard("super-secret", {
      platform: "darwin",
      spawn: mockSpawn({ writes, calls }),
      onCleared,
    });

    expect(writes).toEqual(["super-secret"]);
    expect(onCleared).not.toHaveBeenCalled();
    expect(JSON.stringify(calls)).not.toContain("super-secret");

    await vi.advanceTimersByTimeAsync(CLIPBOARD_CLEAR_DELAY_MS - 1);
    expect(writes).toEqual(["super-secret"]);
    expect(onCleared).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(writes).toEqual(["super-secret", ""]);
    expect(calls).toEqual([
      { command: "pbcopy", args: [] },
      { command: "pbcopy", args: [] },
    ]);
    expect(JSON.stringify(calls)).not.toContain("super-secret");
    expect(onCleared).toHaveBeenCalledTimes(1);
    expect(log).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    expect(info).not.toHaveBeenCalled();
    expect(debug).not.toHaveBeenCalled();
  });

  it("resets the timer when copying again before the delay", async () => {
    const writes: string[] = [];
    const calls: SpawnCall[] = [];
    const spawnFn = mockSpawn({ writes, calls });

    await copyToClipboard("first-secret", {
      platform: "darwin",
      spawn: spawnFn,
      delayMs: 1000,
    });
    await vi.advanceTimersByTimeAsync(600);
    await copyToClipboard("second-secret", {
      platform: "darwin",
      spawn: spawnFn,
      delayMs: 1000,
    });
    await vi.advanceTimersByTimeAsync(600);
    expect(writes).toEqual(["first-secret", "second-secret"]);

    await vi.advanceTimersByTimeAsync(400);
    expect(writes).toEqual(["first-secret", "second-secret", ""]);
    expect(JSON.stringify(calls)).not.toContain("first-secret");
    expect(JSON.stringify(calls)).not.toContain("second-secret");
  });

  it("does not schedule a clear when the copy write fails", async () => {
    const calls: SpawnCall[] = [];
    const missing = Object.assign(new Error("not found"), { code: "ENOENT" });

    await expect(
      copyToClipboard("token", {
        platform: "darwin",
        spawn: mockSpawn({
          writes: [],
          calls,
          failCommands: { pbcopy: missing },
        }),
      }),
    ).rejects.toBeInstanceOf(ClipboardUnavailableError);

    await vi.advanceTimersByTimeAsync(CLIPBOARD_CLEAR_DELAY_MS);
    expect(calls).toEqual([{ command: "pbcopy", args: [] }]);
  });

  it("notifies onError when clearing the clipboard fails", async () => {
    const writes: string[] = [];
    const calls: SpawnCall[] = [];
    let n = 0;
    const spawnFn: SpawnLike = (command, args, options) => {
      n += 1;
      return mockSpawn({
        writes,
        calls,
        failCommands: n === 2 ? { pbcopy: 1 } : undefined,
      })(command, args, options);
    };
    const onError = vi.fn();

    await copyToClipboard("token", {
      platform: "darwin",
      spawn: spawnFn,
      onError,
    });
    await vi.advanceTimersByTimeAsync(CLIPBOARD_CLEAR_DELAY_MS);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(calls)).not.toContain("token");
  });
});

describe("clearClipboardNow", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cancelScheduledClipboardClear();
    vi.useRealTimers();
  });

  it("does nothing when no copied secret is pending", async () => {
    const writes: string[] = [];
    const calls: SpawnCall[] = [];
    await expect(
      clearClipboardNow({ platform: "darwin", spawn: mockSpawn({ writes, calls }) }),
    ).resolves.toBe(false);
    expect(calls).toEqual([]);
  });

  it("overwrites a pending secret immediately and cancels the scheduled clear", async () => {
    const writes: string[] = [];
    const calls: SpawnCall[] = [];
    const onCleared = vi.fn();
    await copyToClipboard("hunter2", {
      platform: "darwin",
      spawn: mockSpawn({ writes, calls }),
      onCleared,
    });

    // Reuses the copy's platform/spawn when called without options.
    await expect(clearClipboardNow()).resolves.toBe(true);
    expect(writes).toEqual(["hunter2", ""]);

    await vi.advanceTimersByTimeAsync(CLIPBOARD_CLEAR_DELAY_MS);
    expect(writes).toEqual(["hunter2", ""]);
    expect(onCleared).not.toHaveBeenCalled();

    await expect(clearClipboardNow()).resolves.toBe(false);
  });
});

describe("macOS concealed copy", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cancelScheduledClipboardClear();
    vi.useRealTimers();
  });

  function fakePasteboard(start = 10) {
    let count = start;
    const copied: string[] = [];
    const pasteboard: MacPasteboard = {
      copyConcealed: vi.fn(async (text: string) => {
        copied.push(text);
        count += 1;
        return count;
      }),
      changeCount: vi.fn(async () => count),
    };
    return { pasteboard, copied, userCopies: () => (count += 1) };
  }

  it("copies through the concealed pasteboard and clears when nothing else was copied", async () => {
    const writes: string[] = [];
    const calls: SpawnCall[] = [];
    const { pasteboard, copied } = fakePasteboard();
    const onCleared = vi.fn();
    await copyToClipboard("super-secret", {
      platform: "darwin",
      spawn: mockSpawn({ writes, calls }),
      pasteboard,
      onCleared,
    });
    expect(copied).toEqual(["super-secret"]);
    expect(calls).toEqual([]);

    await vi.advanceTimersByTimeAsync(CLIPBOARD_CLEAR_DELAY_MS);
    expect(writes).toEqual([""]);
    expect(onCleared).toHaveBeenCalledOnce();
  });

  it("leaves the clipboard alone when the user copied something since", async () => {
    const writes: string[] = [];
    const calls: SpawnCall[] = [];
    const { pasteboard, userCopies } = fakePasteboard();
    await copyToClipboard("super-secret", {
      platform: "darwin",
      spawn: mockSpawn({ writes, calls }),
      pasteboard,
    });
    userCopies();
    await expect(clearClipboardNow()).resolves.toBe(false);
    expect(writes).toEqual([]);
  });

  it("still clears when the changeCount can't be read", async () => {
    const writes: string[] = [];
    const calls: SpawnCall[] = [];
    const { pasteboard } = fakePasteboard();
    vi.mocked(pasteboard.changeCount).mockRejectedValue(new Error("no osascript"));
    await copyToClipboard("super-secret", {
      platform: "darwin",
      spawn: mockSpawn({ writes, calls }),
      pasteboard,
    });
    await expect(clearClipboardNow()).resolves.toBe(true);
    expect(writes).toEqual([""]);
  });

  it("falls back to pbcopy when the concealed copy fails", async () => {
    const writes: string[] = [];
    const calls: SpawnCall[] = [];
    const { pasteboard } = fakePasteboard();
    vi.mocked(pasteboard.copyConcealed).mockRejectedValue(new Error("no osascript"));
    await copyToClipboard("super-secret", {
      platform: "darwin",
      spawn: mockSpawn({ writes, calls }),
      pasteboard,
    });
    expect(writes).toEqual(["super-secret"]);
    expect(calls).toEqual([{ command: "pbcopy", args: [] }]);
    await expect(clearClipboardNow()).resolves.toBe(true);
    expect(writes).toEqual(["super-secret", ""]);
  });
});

describe("Linux secret copy", () => {
  afterEach(() => {
    cancelScheduledClipboardClear();
  });

  it("copies with wl-copy --sensitive so clipboard history skips it", async () => {
    const writes: string[] = [];
    const calls: SpawnCall[] = [];
    await copyToClipboard("super-secret", {
      platform: "linux",
      spawn: mockSpawn({ writes, calls }),
      readClipboard: null,
    });
    expect(calls).toEqual([{ command: "wl-copy", args: ["--sensitive"] }]);
    expect(writes).toEqual(["super-secret"]);
  });

  it("falls back to a plain copy when wl-copy lacks --sensitive", async () => {
    const writes: string[] = [];
    const calls: SpawnCall[] = [];
    const plain = mockSpawn({ writes, calls });
    const oldWlCopy = mockSpawn({ writes: [], calls, failCommands: { "wl-copy": 1 } });
    await copyToClipboard("super-secret", {
      platform: "linux",
      spawn: (command, args, opts) =>
        args.includes("--sensitive") ? oldWlCopy(command, args, opts) : plain(command, args, opts),
      readClipboard: null,
    });
    expect(calls).toEqual([
      { command: "wl-copy", args: ["--sensitive"] },
      { command: "wl-copy", args: [] },
    ]);
    expect(writes).toEqual(["super-secret"]);
  });

  it("clears only while the clipboard still holds the secret", async () => {
    const writes: string[] = [];
    const calls: SpawnCall[] = [];
    let clipboard = "super-secret";
    const options = {
      platform: "linux" as const,
      spawn: mockSpawn({ writes, calls }),
      readClipboard: async () => clipboard,
    };

    await copyToClipboard("super-secret", options);
    await expect(clearClipboardNow()).resolves.toBe(true);
    expect(writes).toEqual(["super-secret", ""]);

    await copyToClipboard("super-secret", options);
    clipboard = "something the user copied";
    await expect(clearClipboardNow()).resolves.toBe(false);
    expect(writes).toEqual(["super-secret", "", "super-secret"]);
  });

  it("still clears when the clipboard can't be read", async () => {
    const writes: string[] = [];
    await copyToClipboard("super-secret", {
      platform: "linux",
      spawn: mockSpawn({ writes, calls: [] }),
      readClipboard: () => Promise.reject(new Error("no wl-paste")),
    });
    await expect(clearClipboardNow()).resolves.toBe(true);
    expect(writes).toEqual(["super-secret", ""]);
  });
});
