import { randomBytes } from "node:crypto";
import { createInterface } from "node:readline";
import {
  DERIVED_TTL_MS,
  MAX_AGENT_REQUEST_BYTES,
  parseAgentRequest,
  relayFingerprint,
} from "./agentBroker.js";
import { askTui } from "./fillSocket.js";

/**
 * `wardrune mcp`: a stdio MCP server for AI agents (TIM-157). Like the browser
 * fill host it has no key and never opens the vault; it relays each tool call
 * to the running TUI's socket. Secrets stay in the TUI, which runs the request
 * and redacts the reply. Newline-delimited JSON-RPC 2.0, tools only.
 */

const PROTOCOL_VERSION = "2025-06-18";
/**
 * The lease token the TUI issued this relay when the user granted a lease
 * (TIM-165). Sent with later requests so the lease covers only this process.
 * In memory only; never in argv, env, a file or tool output.
 */
let leaseToken: string | undefined;
/**
 * This relay's random id (TIM-167). The TUI prompt shows its fingerprint, and
 * `wardrune mcp` prints the same one on start, so the user can match the two.
 * Not a secret and not proof of identity; the lease token is.
 */
const RELAY = randomBytes(16).toString("base64url");
export const RELAY_FINGERPRINT = relayFingerprint(RELAY);

const TOOLS = [
  {
    name: "list_credentials",
    description:
      "List the Wardrune credentials this agent may use: names, the one HTTPS origin each may be sent to, and any allowed methods and path patterns (* one segment, ** any). Requests outside those are refused. Never returns secret values.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "use_credential",
    description:
      "Make one HTTPS request with a credential you cannot see. Put {{name}} in a header value (e.g. Authorization: Bearer {{github}}); Wardrune fills it in, runs curl, and returns the status and body with the secret redacted. The URL must be on the credential's origin. No redirects are followed. Tokens a credential declares in the reply (e.g. access_token) are redacted and kept as short-lived credentials named <credential>.<field>.",
    inputSchema: {
      type: "object",
      properties: {
        credential: { type: "string", description: "Name from list_credentials" },
        method: { type: "string", enum: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"] },
        url: { type: "string", description: "Full https:// URL" },
        headers: {
          type: "object",
          additionalProperties: { type: "string" },
          description: "Header values may contain {{name}}",
        },
        body: { type: "string" },
      },
      required: ["credential", "method", "url"],
      additionalProperties: false,
    },
  },
];

type Ask = (body: unknown) => Promise<unknown>;
type RpcMessage = {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: unknown;
};

const NOT_RUNNING = "Wardrune is not running, or it is locked.";

function text(body: unknown, isError: boolean) {
  return {
    content: [
      { type: "text", text: typeof body === "string" ? body : JSON.stringify(body, null, 2) },
    ],
    isError,
  };
}

async function callTool(params: unknown, ask: Ask) {
  const { name, arguments: args = {} } = (params ?? {}) as { name?: string; arguments?: unknown };
  if (name === "list_credentials") {
    const reply = (await ask({ v: 1, type: "agent-list" })) as
      | { ok: true; credentials: unknown }
      | { ok: false; error: string }
      | null;
    if (!reply) return text(NOT_RUNNING, true);
    return reply.ok ? text(reply.credentials, false) : text(reply.error, true);
  }
  if (name === "use_credential") {
    const { credential, method, url, headers = {}, body } = (args ?? {}) as Record<string, unknown>;
    const request = JSON.stringify({
      v: 1,
      type: "agent-use",
      ...(leaseToken === undefined ? {} : { client: leaseToken }),
      relay: RELAY,
      credential,
      method,
      url,
      headers,
      ...(body === undefined ? {} : { body }),
    });
    // Check here so a bad call gets a real error, not the socket hanging up ("not running").
    if (!parseAgentRequest(request)) {
      return text(
        "Invalid arguments: credential, method and url must be strings, headers an object of strings, body a string.",
        true,
      );
    }
    if (Buffer.byteLength(request) >= MAX_AGENT_REQUEST_BYTES) {
      return text(`Request too large (max ${MAX_AGENT_REQUEST_BYTES / 1024} KB).`, true);
    }
    const reply = (await ask(JSON.parse(request))) as
      | { ok: true; status: number; output: string; client?: unknown; derived?: unknown }
      | { ok: false; error: string; client?: unknown }
      | null;
    if (!reply) return text(NOT_RUNNING, true);
    if (typeof reply.client === "string") leaseToken = reply.client;
    if (!reply.ok) return text(reply.error, true);
    const kept = Array.isArray(reply.derived)
      ? `\n\nKept as credentials you can use as {{name}} on this origin for ${DERIVED_TTL_MS / 60_000} minutes: ${reply.derived.join(", ")}`
      : "";
    return text(`HTTP ${reply.status}\n\n${reply.output}${kept}`, false);
  }
  return text(`Unknown tool ${String(name)}`, true);
}

/** Answer one JSON-RPC message; undefined for notifications. */
export async function handleMessage(message: RpcMessage, ask: Ask = askTui): Promise<unknown> {
  if (!message || typeof message !== "object" || Array.isArray(message)) return undefined;
  const { id, method, params } = message;
  if (id === undefined || id === null) return undefined;
  const result = (value: unknown) => ({ jsonrpc: "2.0", id, result: value });
  switch (method) {
    case "initialize":
      return result({
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: "wardrune", version: "0.1.0" },
      });
    case "ping":
      return result({});
    case "tools/list":
      return result({ tools: TOOLS });
    case "tools/call":
      return result(await callTool(params, ask));
    default:
      return { jsonrpc: "2.0", id, error: { code: -32601, message: `Unknown method ${method}` } };
  }
}

/** Serve MCP on stdin/stdout until stdin closes. */
export async function runMcpServer(
  input: NodeJS.ReadableStream = process.stdin,
  output: NodeJS.WritableStream = process.stdout,
  ask: Ask = askTui,
): Promise<void> {
  const pending = new Set<Promise<void>>();
  for await (const line of createInterface({ input, crlfDelay: Number.POSITIVE_INFINITY })) {
    if (!line.trim()) continue;
    let message: RpcMessage;
    try {
      message = JSON.parse(line) as RpcMessage;
    } catch {
      output.write(
        `${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } })}\n`,
      );
      continue;
    }
    const task = handleMessage(message, ask).then((reply) => {
      if (reply !== undefined) output.write(`${JSON.stringify(reply)}\n`);
    });
    pending.add(task);
    void task.finally(() => pending.delete(task));
  }
  await Promise.all(pending);
}
