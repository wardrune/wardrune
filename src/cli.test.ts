import { describe, expect, it } from "vitest";
import { parseCommand } from "./cli.js";

describe("parseCommand", () => {
  it("runs the TUI with no args", () => {
    expect(parseCommand([])).toEqual({ kind: "tui" });
  });

  it("parses import with exactly one path and no force flag", () => {
    expect(parseCommand(["import", "in.csv"])).toEqual({ kind: "import", src: "in.csv" });
    expect(parseCommand(["import"])).toBeNull();
    expect(parseCommand(["import", "a", "b"])).toBeNull();
    expect(parseCommand(["import", "--force", "in.csv"])).toBeNull();
  });

  it("parses agent import with exactly one .env path", () => {
    expect(parseCommand(["agent", "import", ".env"])).toEqual({
      kind: "agent-import",
      src: ".env",
    });
    expect(parseCommand(["agent", "import"])).toBeNull();
    expect(parseCommand(["agent", "export", ".env"])).toBeNull();
    expect(parseCommand(["agent", "import", "--force", ".env"])).toBeNull();
  });

  it("parses agent setup with an optional .env path", () => {
    expect(parseCommand(["agent", "setup"])).toEqual({ kind: "agent-setup" });
    expect(parseCommand(["agent", "setup", "app/.env"])).toEqual({
      kind: "agent-setup",
      src: "app/.env",
    });
    expect(parseCommand(["agent", "setup", "a", "b"])).toBeNull();
    expect(parseCommand(["agent", "setup", "--force"])).toBeNull();
    expect(parseCommand(["agent"])).toBeNull();
  });

  it("parses backup with and without a path", () => {
    expect(parseCommand(["backup"])).toEqual({ kind: "backup", dest: undefined });
    expect(parseCommand(["backup", "out.json"])).toEqual({ kind: "backup", dest: "out.json" });
  });

  it("parses export with --force before or after the path", () => {
    expect(parseCommand(["export", "out.json"])).toEqual({
      kind: "export",
      dest: "out.json",
      force: false,
    });
    expect(parseCommand(["export", "--force", "out.json"])).toEqual({
      kind: "export",
      dest: "out.json",
      force: true,
    });
    expect(parseCommand(["export", "out.json", "--force"])).toEqual({
      kind: "export",
      dest: "out.json",
      force: true,
    });
  });

  it("parses restore with --force before or after the path", () => {
    expect(parseCommand(["restore", "in.json"])).toEqual({
      kind: "restore",
      src: "in.json",
      force: false,
    });
    expect(parseCommand(["restore", "--force", "in.json"])).toEqual({
      kind: "restore",
      src: "in.json",
      force: true,
    });
    expect(parseCommand(["restore", "in.json", "--force"])).toEqual({
      kind: "restore",
      src: "in.json",
      force: true,
    });
  });

  it("parses mcp", () => {
    expect(parseCommand(["mcp"])).toEqual({ kind: "mcp" });
    expect(parseCommand(["mcp", "x"])).toBeNull();
    expect(parseCommand(["mcp", "--force"])).toBeNull();
  });

  it("parses leak-scan", () => {
    expect(parseCommand(["leak-scan"])).toEqual({ kind: "leak-scan", dirs: [] });
    expect(parseCommand(["leak-scan", "a", "b"])).toEqual({ kind: "leak-scan", dirs: ["a", "b"] });
    expect(parseCommand(["leak-scan", "--force"])).toBeNull();
  });

  it("parses key, trust and share", () => {
    expect(parseCommand(["key"])).toEqual({ kind: "key" });
    expect(parseCommand(["trust", "bob", "wrk1.a.b"])).toEqual({
      kind: "trust",
      name: "bob",
      key: "wrk1.a.b",
    });
    expect(
      parseCommand(["share", "--to", "bob", "--tag", "family", "--expires", "7", "out.wrs"]),
    ).toEqual({
      kind: "share",
      dest: "out.wrs",
      to: "bob",
      tag: "family",
      expiresDays: 7,
      force: false,
    });
    expect(parseCommand(["share", "--to", "bob", "out.wrs"])).toBeNull();
    expect(
      parseCommand(["share", "--to", "bob", "--entry", "a", "--tag", "b", "x.wrs"]),
    ).toBeNull();
    expect(
      parseCommand(["share", "--to", "bob", "--entry", "a", "--expires", "0", "x.wrs"]),
    ).toBeNull();
    expect(
      parseCommand(["share", "--to", "b", "--entry", "a", "--expires", "1e9", "x"]),
    ).toBeNull();
    expect(parseCommand(["import", "x.wrs", "--to", "bob"])).toBeNull();
  });

  it("parses agent-log export", () => {
    expect(parseCommand(["agent-log", "--export", "log.json"])).toEqual({
      kind: "agent-log",
      dest: "log.json",
      format: "json",
      force: false,
    });
    expect(parseCommand(["agent-log", "--export", "l.csv", "--format", "csv", "--force"])).toEqual({
      kind: "agent-log",
      dest: "l.csv",
      format: "csv",
      force: true,
    });
    expect(parseCommand(["agent-log"])).toBeNull();
    expect(parseCommand(["agent-log", "--export", "l", "--format", "xml"])).toBeNull();
    expect(parseCommand(["agent-log", "--export", "l", "extra"])).toBeNull();
    expect(parseCommand(["export", "--format", "csv", "x"])).toBeNull();
  });

  it("parses browser install and uninstall", () => {
    expect(parseCommand(["browser", "install"])).toEqual({ kind: "browser", action: "install" });
    expect(parseCommand(["browser", "uninstall"])).toEqual({
      kind: "browser",
      action: "uninstall",
    });
    expect(parseCommand(["browser"])).toBeNull();
    expect(parseCommand(["browser", "fill"])).toBeNull();
    expect(parseCommand(["browser", "install", "--force"])).toBeNull();
  });

  it("parses kit with no args", () => {
    expect(parseCommand(["kit"])).toEqual({ kind: "kit" });
  });

  it("parses kit --shares and recover", () => {
    expect(parseCommand(["kit", "--shares", "2/3"])).toEqual({
      kind: "kit",
      shares: { k: 2, n: 3 },
    });
    expect(parseCommand(["recover"])).toEqual({ kind: "recover" });
  });

  it("parses kit --paper and restore --paper", () => {
    expect(parseCommand(["kit", "--paper", "copy.html"])).toEqual({
      kind: "kit",
      paper: "copy.html",
      force: false,
    });
    expect(parseCommand(["kit", "--paper", "--force", "copy.html"])).toMatchObject({ force: true });
    expect(parseCommand(["restore", "--paper", "scans"])).toEqual({
      kind: "restore",
      src: "scans",
      force: false,
      paper: true,
    });
  });

  it.each([
    [["restore"]],
    [["restore", "a", "b"]],
    [["restore", "--bogus", "a"]],
    [["backup", "--force"]],
    [["backup", "a", "b"]],
    [["export"]],
    [["export", "a", "b"]],
    [["--force"]],
    [["unlock"]],
    [["kit", "out.txt"]],
    [["kit", "--force"]],
    [["kit", "--shares", "1/3"]],
    [["kit", "--shares", "3/2"]],
    [["kit", "--shares", "2"]],
    [["backup", "--shares", "2/3"]],
    [["recover", "x"]],
    [["kit", "--paper"]],
    [["kit", "--paper", "--shares", "2/3", "x.html"]],
    [["backup", "--paper", "x"]],
  ])("rejects %j", (argv) => {
    expect(parseCommand(argv)).toBeNull();
  });
});
