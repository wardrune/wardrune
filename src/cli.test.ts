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
  ])("rejects %j", (argv) => {
    expect(parseCommand(argv)).toBeNull();
  });
});
