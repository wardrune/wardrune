import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { claudeAddArgs, findOnPath, mcpJson, mcpServer, shellLine } from "./agentSetup.js";

let dir: string;

beforeEach(() => {
  // Resolved because macOS temp folders sit behind a symlink and mcpServer returns real paths.
  dir = realpathSync(mkdtempSync(path.join(tmpdir(), "wr-setup-")));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function executable(file: string): string {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, "#!/bin/sh\n");
  chmodSync(file, 0o755);
  return file;
}

describe("findOnPath", () => {
  it("finds the first executable and skips plain files", () => {
    const plain = path.join(dir, "a", "claude");
    mkdirSync(path.dirname(plain));
    writeFileSync(plain, "", { mode: 0o644 });
    const real = executable(path.join(dir, "b", "claude"));
    executable(path.join(dir, "c", "claude"));
    const envPath = ["", path.join(dir, "a"), path.join(dir, "b"), path.join(dir, "c")].join(
      path.delimiter,
    );
    expect(findOnPath("claude", envPath)).toBe(real);
    expect(findOnPath("nope", envPath)).toBeNull();
  });
});

describe("mcpServer", () => {
  it("uses bare wardrune when the one on PATH is this script", () => {
    const script = executable(path.join(dir, "lib", "dist", "index.js"));
    const link = path.join(dir, "bin", "wardrune");
    mkdirSync(path.dirname(link));
    symlinkSync(script, link);
    expect(mcpServer({ script, onPath: link, execArgv: ["--x"], home: "" })).toEqual({
      command: "wardrune",
      args: ["mcp"],
      env: {},
    });
  });

  it("falls back to this node, its loader flags and the script path", () => {
    const script = executable(path.join(dir, "src", "index.ts"));
    const other = executable(path.join(dir, "bin", "wardrune"));
    expect(
      mcpServer({
        script,
        onPath: other,
        execPath: "/usr/bin/node",
        execArgv: ["--import", "tsx"],
        home: "vault-home",
      }),
    ).toEqual({
      command: "/usr/bin/node",
      args: ["--import", "tsx", script, "mcp"],
      env: { WARDRUNE_HOME: path.resolve("vault-home") },
    });
  });
});

describe("agent config", () => {
  const server = { command: "wardrune", args: ["mcp"], env: { WARDRUNE_HOME: "/v/my home" } };

  it("builds a user-scoped claude mcp add with WARDRUNE_HOME", () => {
    expect(claudeAddArgs(server)).toEqual([
      "mcp",
      "add",
      "--scope",
      "user",
      "-e",
      "WARDRUNE_HOME=/v/my home",
      "wardrune",
      "--",
      "wardrune",
      "mcp",
    ]);
    expect(shellLine(["claude", ...claudeAddArgs(server)])).toBe(
      "claude mcp add --scope user -e 'WARDRUNE_HOME=/v/my home' wardrune -- wardrune mcp",
    );
  });

  it("prints a generic mcpServers block, env only when set", () => {
    expect(JSON.parse(mcpJson(server))).toEqual({
      mcpServers: { wardrune: { command: "wardrune", args: ["mcp"], env: server.env } },
    });
    expect(JSON.parse(mcpJson({ ...server, env: {} })).mcpServers.wardrune).not.toHaveProperty(
      "env",
    );
  });

  it("quotes single quotes for the shell", () => {
    expect(shellLine(["a'b", "plain"])).toBe("'a'\\''b' plain");
  });
});
