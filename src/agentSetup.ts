import { accessSync, constants, realpathSync } from "node:fs";
import path from "node:path";

/** How an agent starts `wardrune mcp` (TIM-190). Holds paths only, never a secret. */
export type McpServer = { command: string; args: string[]; env: Record<string, string> };

/** First executable named `name` on `PATH`, or null. */
export function findOnPath(name: string, envPath = process.env.PATH ?? ""): string | null {
  for (const dir of envPath.split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, name);
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {}
  }
  return null;
}

/**
 * `wardrune mcp` as this install runs it: bare `wardrune` when the one on PATH is this
 * script, else this node and script (with its loader flags, so `npm run dev` works too).
 * `WARDRUNE_HOME` travels along when set, since the relay finds the TUI's socket there.
 */
export function mcpServer(
  options: {
    script?: string;
    execPath?: string;
    execArgv?: string[];
    onPath?: string | null;
    home?: string;
  } = {},
): McpServer {
  const {
    script = process.argv[1] ?? "",
    execPath = process.execPath,
    execArgv = process.execArgv,
    onPath = findOnPath("wardrune"),
    home = process.env.WARDRUNE_HOME,
  } = options;
  const env: Record<string, string> = home ? { WARDRUNE_HOME: path.resolve(home) } : {};
  const self = resolve(script);
  if (onPath && self && resolve(onPath) === self)
    return { command: "wardrune", args: ["mcp"], env };
  return { command: execPath, args: [...execArgv, self || script, "mcp"], env };
}

function resolve(file: string): string {
  if (!file) return "";
  try {
    return realpathSync(file);
  } catch {
    return path.resolve(file);
  }
}

/** Arguments for `claude mcp add`: user scope, so every project's agent sees it. */
export function claudeAddArgs(server: McpServer): string[] {
  const env = Object.entries(server.env).flatMap(([key, value]) => ["-e", `${key}=${value}`]);
  return [
    "mcp",
    "add",
    "--scope",
    "user",
    ...env,
    "wardrune",
    "--",
    server.command,
    ...server.args,
  ];
}

/** The `mcpServers` block most MCP clients (Cursor, Claude Desktop, Windsurf...) read. */
export function mcpJson(server: McpServer): string {
  const entry = {
    command: server.command,
    args: server.args,
    ...(Object.keys(server.env).length ? { env: server.env } : {}),
  };
  return JSON.stringify({ mcpServers: { wardrune: entry } }, null, 2);
}

/** One command line to paste into a POSIX shell. */
export function shellLine(argv: string[]): string {
  return argv
    .map((arg) => (/^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, "'\\''")}'`))
    .join(" ");
}
