import { describe, expect, it } from "vitest";
import { parseCommand } from "./cli.js";

describe("parseCommand", () => {
  it("runs the TUI with no args", () => {
    expect(parseCommand([])).toEqual({ kind: "tui" });
  });

  it("parses backup with and without a path", () => {
    expect(parseCommand(["backup"])).toEqual({ kind: "backup", dest: undefined });
    expect(parseCommand(["backup", "out.json"])).toEqual({ kind: "backup", dest: "out.json" });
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
    [["--force"]],
    [["unlock"]],
  ])("rejects %j", (argv) => {
    expect(parseCommand(argv)).toBeNull();
  });
});
