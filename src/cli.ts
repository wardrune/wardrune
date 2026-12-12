import { parseArgs } from "node:util";

export const USAGE =
  "Usage: wardrune | wardrune backup [path] | wardrune restore [--force] [--paper] <path> | wardrune import <path> | wardrune agent setup [.env] | wardrune agent import <.env> | wardrune export [--force] <path> | wardrune kit [--shares K/N | --paper [--force] <out.html>] | wardrune recover | wardrune browser install|uninstall | wardrune mcp | wardrune agent-log --export <path> [--format json|csv] [--force] | wardrune leak-scan [dir...] | wardrune key | wardrune trust <name> <key> | wardrune share --to <name> (--entry <name> | --tag <tag>) [--expires <days>] [--force] <out.wrs>\n" +
  "kit --shares, recover, import (including share.wrs bundles), agent setup, agent import, export, agent-log, leak-scan, key, trust and share ask for the master password without echo; for scripts they read one line from stdin. Never put it on a command line (shell history).\n";

export type Command =
  | { kind: "tui" }
  | { kind: "import"; src: string }
  | { kind: "agent-import"; src: string }
  | { kind: "agent-setup"; src?: string }
  | { kind: "backup"; dest: string | undefined }
  | { kind: "restore"; src: string; force: boolean; paper?: boolean }
  | { kind: "export"; dest: string; force: boolean }
  | { kind: "kit"; shares?: { k: number; n: number }; paper?: string; force?: boolean }
  | { kind: "recover" }
  | { kind: "browser"; action: "install" | "uninstall" }
  | { kind: "mcp" }
  | { kind: "agent-log"; dest: string; format: "json" | "csv"; force: boolean }
  | { kind: "leak-scan"; dirs: string[] }
  | { kind: "key" }
  | { kind: "trust"; name: string; key: string }
  | {
      kind: "share";
      dest: string;
      to: string;
      entry?: string;
      tag?: string;
      expiresDays?: number;
      force: boolean;
    };

function parse(argv: string[]) {
  return parseArgs({
    args: argv,
    allowPositionals: true,
    strict: true,
    options: {
      force: { type: "boolean" },
      export: { type: "string" },
      format: { type: "string" },
      to: { type: "string" },
      entry: { type: "string" },
      tag: { type: "string" },
      expires: { type: "string" },
      shares: { type: "string" },
      paper: { type: "boolean" },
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
  const { to, entry, tag, expires } = values;
  if (command === "share") {
    const days = expires === undefined ? undefined : Number(expires);
    const valid =
      rest.length === 1 &&
      to &&
      (entry === undefined) !== (tag === undefined) &&
      (days === undefined || (days > 0 && days <= 3650));
    return valid
      ? {
          kind: "share",
          dest: rest[0],
          to,
          ...(entry !== undefined ? { entry } : { tag }),
          ...(days !== undefined ? { expiresDays: days } : {}),
          force,
        }
      : null;
  }
  if ([to, entry, tag, expires].some((value) => value !== undefined)) return null;
  const paper = values.paper === true;
  if (command === "kit") {
    if (paper) {
      return values.shares === undefined && rest.length === 1
        ? { kind: "kit", paper: rest[0], force }
        : null;
    }
    if (force || rest.length) return null;
    if (values.shares === undefined) return { kind: "kit" };
    const match = /^(\d{1,3})\/(\d{1,3})$/.exec(values.shares);
    const [k, n] = match ? [Number(match[1]), Number(match[2])] : [0, 0];
    return k >= 2 && n >= k && n <= 255 ? { kind: "kit", shares: { k, n } } : null;
  }
  if (values.shares !== undefined) return null;
  if (command === "recover") {
    return !force && rest.length === 0 ? { kind: "recover" } : null;
  }
  if (command === "restore") {
    return rest.length === 1
      ? { kind: "restore", src: rest[0], force, ...(paper ? { paper } : {}) }
      : null;
  }
  if (paper) return null;
  if (command === "key") {
    return !force && rest.length === 0 ? { kind: "key" } : null;
  }
  if (command === "trust") {
    return !force && rest.length === 2 ? { kind: "trust", name: rest[0], key: rest[1] } : null;
  }

  if (command === undefined) {
    return force ? null : { kind: "tui" };
  }
  if (command === "agent") {
    if (force) return null;
    if (rest[0] === "setup" && rest.length <= 2) {
      return rest[1] === undefined
        ? { kind: "agent-setup" }
        : { kind: "agent-setup", src: rest[1] };
    }
    return rest.length === 2 && rest[0] === "import"
      ? { kind: "agent-import", src: rest[1] }
      : null;
  }
  if (command === "import") {
    return !force && rest.length === 1 ? { kind: "import", src: rest[0] } : null;
  }
  if (command === "backup") {
    return force || rest.length > 1 ? null : { kind: "backup", dest: rest[0] };
  }
  if (command === "export") {
    return rest.length === 1 ? { kind: "export", dest: rest[0], force } : null;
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
