import { parseArgs } from "node:util";

export const USAGE =
  "Usage: wardrune | wardrune backup [path] | wardrune restore [--force] <path> | wardrune import <path> | wardrune export [--force] <path> | wardrune kit | wardrune browser install|uninstall | wardrune mcp | wardrune agent-log --export <path> [--format json|csv] [--force] | wardrune leak-scan [dir...]\n" +
  "import, export, agent-log and leak-scan ask for the master password without echo; for scripts they read one line from stdin. Never put it on a command line (shell history).\n";

export type Command =
  | { kind: "tui" }
  | { kind: "import"; src: string }
  | { kind: "backup"; dest: string | undefined }
  | { kind: "restore"; src: string; force: boolean }
  | { kind: "export"; dest: string; force: boolean }
  | { kind: "kit" }
  | { kind: "browser"; action: "install" | "uninstall" }
  | { kind: "mcp" }
  | { kind: "agent-log"; dest: string; format: "json" | "csv"; force: boolean }
  | { kind: "leak-scan"; dirs: string[] };

function parse(argv: string[]) {
  return parseArgs({
    args: argv,
    allowPositionals: true,
    strict: true,
    options: {
      force: { type: "boolean" },
      export: { type: "string" },
      format: { type: "string" },
    },
  });
}

/** Parse argv (without node/script). Returns null for anything that should print usage. */
export function parseCommand(argv: string[]): Command | null {
  let parsed: ReturnType<typeof parse>;
  try {
    parsed = parse(argv);
  } catch {
    return null;
  }

  const { values, positionals } = parsed;
  const [command, ...rest] = positionals;
  const force = values.force === true;
  const { export: logDest, format = "json" } = values;
  if (command === "agent-log") {
    return rest.length === 0 && logDest && (format === "json" || format === "csv")
      ? { kind: "agent-log", dest: logDest, format, force }
      : null;
  }
  if (logDest !== undefined || values.format !== undefined) return null;

  if (command === undefined) {
    return force ? null : { kind: "tui" };
  }
  if (command === "import") {
    return !force && rest.length === 1 ? { kind: "import", src: rest[0] } : null;
  }
  if (command === "backup") {
    return force || rest.length > 1 ? null : { kind: "backup", dest: rest[0] };
  }
  if (command === "restore") {
    return rest.length === 1 ? { kind: "restore", src: rest[0], force } : null;
  }
  if (command === "export") {
    return rest.length === 1 ? { kind: "export", dest: rest[0], force } : null;
  }
  if (command === "kit") {
    return !force && rest.length === 0 ? { kind: "kit" } : null;
  }
  if (command === "leak-scan") {
    return force ? null : { kind: "leak-scan", dirs: rest };
  }
  if (command === "mcp") {
    return !force && rest.length === 0 ? { kind: "mcp" } : null;
  }
  if (command === "browser") {
    const [action] = rest;
    return !force && rest.length === 1 && (action === "install" || action === "uninstall")
      ? { kind: "browser", action }
      : null;
  }
  return null;
}
