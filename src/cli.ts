import { parseArgs } from "node:util";

export const USAGE =
  "Usage: wardrune | wardrune backup [path] | wardrune restore [--force] <path> | wardrune export [--force] <path>\n";

export type Command =
  | { kind: "tui" }
  | { kind: "backup"; dest: string | undefined }
  | { kind: "restore"; src: string; force: boolean }
  | { kind: "export"; dest: string; force: boolean };

function parse(argv: string[]) {
  return parseArgs({
    args: argv,
    allowPositionals: true,
    strict: true,
    options: { force: { type: "boolean" } },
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

  if (command === undefined) {
    return force ? null : { kind: "tui" };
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
  return null;
}
