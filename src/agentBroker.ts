import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import type { AgentUse, Approval } from "./agentGate.js";
import { originKey } from "./fillMatch.js";
import { isExpired } from "./health.js";
import type { VaultEntry } from "./types.js";

/**
 * Agent Broker (TIM-157, on by default since TIM-173). An AI agent asks the running TUI to make one
 * HTTPS request with a credential; the TUI fills `{{name}}` into the headers,
 * runs curl, and returns the response with the secret redacted. The value
 * never crosses the socket. Only main-vault API key and password entries
 * tagged `agent` are visible, and each may reach only the origin of its own
 * URL. Every use is approved in the TUI (`agentGate.ts`).
 */

export const AGENT_TAG = "agent";
export const MAX_OUTPUT_BYTES = 64 * 1024;
const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]);
const HEADER_NAME = /^[A-Za-z0-9-]{1,64}$/;
/** Shape of a lease token the TUI issues (base64url of 32 random bytes). */
const CLIENT_TOKEN = /^[A-Za-z0-9_-]{43}$/;
/** Shape of a relay id (base64url of 16 random bytes). */
const RELAY_ID = /^[A-Za-z0-9_-]{22}$/;

/**
 * What the prompt and `wardrune mcp` show for a relay id (TIM-167): 48 bits of
 * its SHA-256 as `xxxx-xxxx-xxxx`. A same-user program could grind an id to
 * match a fingerprint it has seen, so it is a hint; `leaseHolder` is the proof.
 */
export function relayFingerprint(relay: string): string {
  const hex = createHash("sha256").update(relay).digest("hex").slice(0, 12);
  return hex.match(/.{4}/g)?.join("-") ?? hex;
}
/** Headers that can route a request to another site behind a shared CDN or proxy. */
const ROUTING_HEADERS = new Set([
  "host",
  "forwarded",
  "x-forwarded-host",
  "x-forwarded-server",
  "x-host",
  "x-original-url",
  "x-rewrite-url",
]);
/** Shorter secrets are hidden from agents: exact-match redaction of them is a guessing oracle. */
/** curl --max-time; the TUI socket waits for approval plus this. */
export const CURL_MAX_TIME_S = 30;

export const MIN_SECRET_LENGTH = 8;
/** Socket request cap for agent requests (bodies included). */
export const MAX_AGENT_REQUEST_BYTES = 64 * 1024;

/** What an entry allows (TIM-177). An omitted list allows anything, today's behaviour. */
export type AgentLimits = { methods?: string[]; paths?: string[] };

/** How long a token kept from a reply lives (TIM-181); lock drops it sooner. */
export const DERIVED_TTL_MS = 15 * 60_000;

export type Credential = {
  id: string;
  name: string;
  origin: string;
  secret: string;
  /** Reply fields kept as derived credentials (TIM-181); only on vault entries. */
  returns?: string[];
  /** Epoch ms; only on derived credentials, which live in memory. */
  expires?: number;
  /** API key expiry date (TIM-182), set once it has passed; only on vault entries. */
  expiredOn?: string;
} & AgentLimits;

/** Reply fields for the form: space or comma separated dotted paths (`access_token`, `data.token`). */
export function parseAgentReturns(input: string): string[] | string {
  const fields = [...new Set(input.split(/[\s,]+/).filter(Boolean))];
  const bad = fields.find((field) => !/^[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)*$/.test(field));
  return bad ? `Field ${bad} must be a dotted path like access_token or data.token` : fields;
}

/**
 * The value at a dotted path of a JSON reply, else of a form-encoded one (top level only; a
 * repeated form field gives an array). ponytail: a JSON reply with a duplicate key yields only
 * the last value, so the others are not redacted; only a hostile origin, which holds the token
 * anyway, would send one.
 */
function replyField(body: string, path: string): unknown {
  let value: unknown;
  try {
    value = JSON.parse(body);
  } catch {
    const all = new URLSearchParams(body).getAll(path);
    return all.length > 1 ? all : all[0];
  }
  for (const key of path.split(".")) {
    if (!value || typeof value !== "object" || !Object.hasOwn(value, key)) return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}

/** Method list for the form: space or comma separated, uppercased. A string is the error. */
export function parseAgentMethods(input: string): string[] | string {
  const methods = [
    ...new Set(
      input
        .toUpperCase()
        .split(/[\s,]+/)
        .filter(Boolean),
    ),
  ];
  const bad = methods.find((method) => !METHODS.has(method));
  return bad ? `Unknown method ${bad}; use ${[...METHODS].join(", ")}` : methods;
}

/** Path patterns for the form: space or comma separated, each starting with `/`. A string is the error. */
export function parseAgentPaths(input: string): string[] | string {
  const paths = [...new Set(input.split(/[\s,]+/).filter(Boolean))];
  const bad = paths.find(
    (path) => !/^\/[A-Za-z0-9._~!$&'()*+;=:@/-]*$/.test(path) || /\*{3}/.test(path),
  );
  return bad ? `Path ${bad} must start with / and use plain URL path characters` : paths;
}

/** `*` is any run inside one segment, `**` any run across segments; everything else is literal. */
function patternRegex(pattern: string): RegExp {
  const body = pattern
    .split(/(\*\*|\*)/)
    .map((part) =>
      part === "**" ? ".*" : part === "*" ? "[^/]*" : part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
    )
    .join("");
  return new RegExp(`^${body}$`);
}

/**
 * Whether `pathname` (already `..`-resolved by `new URL`) matches a pattern. An encoded `/`,
 * `\`, `%` or NUL is refused outright: servers decode those differently, so a path that looks
 * like one segment here could be two there. Matching is on the decoded path.
 */
export function pathAllowed(pathname: string, patterns: readonly string[]): boolean {
  if (/%(2f|5c|25|00)|\\/i.test(pathname)) return false;
  let path: string;
  try {
    path = decodeURIComponent(pathname);
  } catch {
    return false;
  }
  return patterns.some((pattern) => patternRegex(pattern).test(path));
}

/** Why a request falls outside the entry's limits, or null when it fits. */
function outsideLimits(credential: Credential, method: string, pathname: string): string | null {
  if (credential.methods && !credential.methods.includes(method)) {
    return `${credential.name} may only use ${credential.methods.join(", ") || "no methods"}`;
  }
  if (credential.paths && !pathAllowed(pathname, credential.paths)) {
    return `${credential.name} may only reach ${credential.paths.join(", ") || "no paths"}`;
  }
  return null;
}

function credentials(entries: readonly VaultEntry[]): Credential[] {
  const found: Credential[] = [];
  for (const entry of entries) {
    if (!entry.tags?.includes(AGENT_TAG)) continue;
    if (entry.type !== "apiKey" && entry.type !== "password") continue;
    const origin = originKey(entry.url);
    const secret = entry.type === "apiKey" ? entry.key : entry.password;
    if (origin?.startsWith("https://") && secret.length >= MIN_SECRET_LENGTH)
      found.push({
        id: entry.id,
        name: entry.name,
        origin,
        secret,
        ...(entry.agentMethods ? { methods: entry.agentMethods } : {}),
        ...(entry.agentPaths ? { paths: entry.agentPaths } : {}),
        ...(entry.agentReturns?.length ? { returns: entry.agentReturns } : {}),
        ...(entry.type === "apiKey" && entry.expiresAt && isExpired(entry)
          ? { expiredOn: entry.expiresAt }
          : {}),
      });
  }
  return found;
}

/**
 * Derived tokens whose parent is still an agent credential that declares the field, with the
 * parent's current name, origin and limits, so editing or untagging the parent takes effect at once.
 */
function withParents(entries: readonly VaultEntry[], derived: readonly Credential[]): Credential[] {
  const parents = credentials(entries);
  return derived.flatMap((item) => {
    const cut = item.id.lastIndexOf("#");
    const field = item.id.slice(cut + 1);
    const parent = parents.find((p) => p.id === item.id.slice(0, cut));
    if (!parent?.returns?.includes(field)) return [];
    return [
      {
        id: item.id,
        name: `${parent.name}.${field}`,
        origin: parent.origin,
        secret: item.secret,
        ...(item.expires === undefined ? {} : { expires: item.expires }),
        ...(parent.methods ? { methods: parent.methods } : {}),
        ...(parent.paths ? { paths: parent.paths } : {}),
      },
    ];
  });
}

export type CredentialInfo = { name: string; host: string; expires?: string } & AgentLimits;

/** Names, allowed hosts, limits and expiry only, never values. `derived`: live tokens kept from replies. */
export function listCredentials(
  entries: readonly VaultEntry[],
  derived: readonly Credential[] = [],
): CredentialInfo[] {
  return [...credentials(entries), ...withParents(entries, derived)].map(
    ({ name, origin, methods, paths, expires }) => ({
      name,
      host: origin,
      ...(methods ? { methods } : {}),
      ...(paths ? { paths } : {}),
      ...(expires === undefined ? {} : { expires: new Date(expires).toISOString() }),
    }),
  );
}

export type UseRequest = {
  /** Lease token from an earlier approval's reply (TIM-165); absent until one is granted. Never logged. */
  client?: string;
  /** The relay's random per-process id; its fingerprint is shown in the prompt (TIM-167). Never logged. */
  relay?: string;
  credential: string;
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: string;
};

export type AgentRequest =
  | { v: 1; type: "agent-list" }
  | ({ v: 1; type: "agent-use" } & UseRequest);

/** A well-formed agent socket request, else null. Shape only; `requestWithCredential` checks policy. */
export function parseAgentRequest(text: string): AgentRequest | null {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const {
    v,
    type,
    client,
    relay,
    credential,
    method,
    url,
    headers,
    body: payload,
  } = body as Record<string, unknown>;
  if (v !== 1) return null;
  if (type === "agent-list") return Object.keys(body).length === 2 ? { v, type } : null;
  if (type !== "agent-use") return null;
  const headersOk =
    headers !== null &&
    typeof headers === "object" &&
    !Array.isArray(headers) &&
    Object.values(headers).every((value) => typeof value === "string");
  if (
    (client !== undefined && (typeof client !== "string" || !CLIENT_TOKEN.test(client))) ||
    (relay !== undefined && (typeof relay !== "string" || !RELAY_ID.test(relay))) ||
    typeof credential !== "string" ||
    typeof method !== "string" ||
    typeof url !== "string" ||
    !headersOk ||
    (payload !== undefined && typeof payload !== "string")
  ) {
    return null;
  }
  return {
    v,
    type,
    ...(client === undefined ? {} : { client }),
    ...(relay === undefined ? {} : { relay }),
    credential,
    method,
    url,
    headers: headers as Record<string, string>,
    ...(payload === undefined ? {} : { body: payload }),
  };
}

/**
 * `client`: the lease token for the relay to send next time, when the approval granted or used a lease.
 * `derived`: names of tokens kept from this reply (TIM-181), usable as `{{name}}` until they expire.
 */
export type UseReply =
  | { ok: true; status: number; output: string; client?: string; derived?: string[] }
  | { ok: false; error: string; client?: string };

export type CurlResult = { code: number | null; stdout: string; stderr: string };
export type CurlRunner = (
  args: string[],
  stdin: string,
  signal?: AbortSignal,
) => Promise<CurlResult>;

/**
 * Base64 runs fixed by `bytes` alone when they sit at byte offset 0, 1 or 2 of
 * a longer encoded string, such as `user:secret` in a Basic auth header.
 */
function base64Cores(bytes: Buffer): string[] {
  return [0, 1, 2].map((shift) => {
    const total = shift + bytes.length;
    const b64 = Buffer.concat([Buffer.alloc(shift), bytes]).toString("base64");
    // Skip chars that mix in the bytes before; keep whole groups plus the
    // trailing chars not mixed with the bytes after.
    return b64.slice([0, 2, 3][shift], Math.floor(total / 3) * 4 + (total % 3));
  });
}

/**
 * The secret plus its base64 (standard, URL-safe, padded or not, at any byte
 * offset), percent-encoded and hex forms, and those with `/` JSON-escaped as
 * `\/`, longest first.
 */
function secretForms(secret: string): string[] {
  const bytes = Buffer.from(secret);
  const padded = bytes.toString("base64");
  const b64 = [padded, padded.replace(/=+$/, ""), ...base64Cores(bytes)];
  const pct = [encodeURIComponent(secret), new URLSearchParams({ s: secret }).toString().slice(2)];
  const hex = bytes.toString("hex");
  const forms = [
    ...b64,
    ...b64.map((s) => s.replace(/\+/g, "-").replace(/\//g, "_")),
    ...pct,
    ...pct.map((s) => s.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase())),
    hex,
    hex.toUpperCase(),
  ].filter((f) => f.length >= MIN_SECRET_LENGTH);
  const escaped = [secret, ...forms]
    .filter((f) => f.includes("/"))
    .map((f) => f.replaceAll("/", "\\/"));
  return [...new Set([secret, ...forms, ...escaped])].sort((a, b) => b.length - a.length);
}

/** Replace every occurrence of `secret`, and of its encoded forms, with a marker. */
export function redact(text: string, name: string, secret: string): string {
  if (!secret) return text;
  for (const form of secretForms(secret)) text = text.split(form).join(`[redacted:${name}]`);
  return text;
}

/**
 * Check policy, then run curl with the secret only in headers piped on stdin
 * (`-H @-`), never in argv. Every string returned is redacted.
 */
export async function requestWithCredential(
  entries: readonly VaultEntry[],
  request: UseRequest,
  run: CurlRunner = runCurl,
  {
    signal,
    approve,
    blocked,
    derived = () => [],
    keep,
  }: {
    /** Aborting kills curl (the vault locked). */
    signal?: AbortSignal;
    /** Asked after every policy check passes, before curl runs. */
    approve?: (use: AgentUse) => Promise<Approval>;
    /** Told when a request falls outside the entry's limits; refused with no prompt (TIM-177). */
    blocked?: (use: AgentUse) => void;
    /**
     * Live tokens kept from earlier replies (TIM-181); usable like entries, redacted from every reply.
     * Read again after approval and after curl, since another request may have added or expired one.
     */
    derived?: () => readonly Credential[];
    /** Given each token kept from this reply; the caller stores it in memory and sets `expires`. */
    keep?: (credential: Credential) => void;
  } = {},
): Promise<UseReply> {
  const live = () => withParents(entries, derived());
  const matches = [...credentials(entries), ...live()].filter(
    (item) => item.name === request.credential,
  );
  if (matches.length !== 1) {
    return {
      ok: false,
      error: matches.length ? "Two credentials share that name" : "No such agent credential",
    };
  }
  const [credential] = matches;
  const method = request.method.toUpperCase();
  if (!METHODS.has(method)) return { ok: false, error: `Method ${request.method} not allowed` };
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return { ok: false, error: "Bad URL" };
  }
  // curl gets `url.href`, the exact string checked here, so its URL parser can't disagree.
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    originKey(url.href) !== credential.origin
  ) {
    return { ok: false, error: `${credential.name} may only be sent to ${credential.origin}` };
  }
  if (/[\r\n]/.test(credential.secret)) return { ok: false, error: "Secret has a line break" };
  const placeholder = `{{${credential.name}}}`;
  if (request.url.includes("{{") || request.body?.includes("{{")) {
    return { ok: false, error: "Placeholders are only allowed in header values" };
  }
  const lines: string[] = [];
  for (const [name, value] of Object.entries(request.headers)) {
    // Control characters (NUL, CR, LF, ...) would end or split the line curl reads from stdin. Tab is allowed.
    const control = [...value].some((c) => (c < " " && c !== "\t") || c === "\u007f");
    if (!HEADER_NAME.test(name) || control) {
      return { ok: false, error: `Bad header ${name}` };
    }
    if (ROUTING_HEADERS.has(name.toLowerCase())) {
      return { ok: false, error: `Header ${name} is not allowed` };
    }
    const rest = value.split(placeholder).join("");
    if (rest.includes("{{")) return { ok: false, error: "Unknown placeholder in headers" };
    lines.push(`${name}: ${value.split(placeholder).join(credential.secret)}`);
  }
  const use: AgentUse = {
    entryId: credential.id,
    name: credential.name,
    origin: credential.origin,
    method,
    path: url.pathname,
    query: url.search,
    ...(credential.methods ? { methods: credential.methods } : {}),
    ...(credential.paths ? { paths: credential.paths } : {}),
    ...(credential.expiredOn ? { expiredOn: credential.expiredOn } : {}),
    ...(request.relay === undefined ? {} : { relay: relayFingerprint(request.relay) }),
  };
  // Before any prompt or lease, so no approval can widen the limits.
  const outside = outsideLimits(credential, method, url.pathname);
  if (outside) {
    blocked?.(use);
    return { ok: false, error: outside };
  }
  let issued: string | undefined;
  if (approve) {
    const approval = await approve(use);
    if (!approval.ok) return { ok: false, error: approval.error };
    issued = approval.client;
  }
  // A derived token may have expired, or been replaced, while the prompt or queue waited.
  if (
    credential.expires !== undefined &&
    !derived().some((item) => item.id === credential.id && item.secret === credential.secret)
  ) {
    return {
      ok: false,
      error: `${credential.name} expired; get a new one`,
      ...(issued ? { client: issued } : {}),
    };
  }
  const args = [
    "-q", // ignore ~/.curlrc
    "-sS",
    "--proto",
    "=https",
    "--max-time",
    String(CURL_MAX_TIME_S),
    // -X HEAD would wait for a body that never comes.
    ...(method === "HEAD" ? ["--head"] : ["-X", method]),
    "-H",
    "@-",
    "-w",
    "\n%{http_code}",
    ...(request.body === undefined ? [] : ["--data-raw", request.body]),
    "--url",
    url.href,
  ];
  const result = await run(args, lines.length ? `${lines.join("\n")}\n` : "", signal);
  // Locking cleared the lease, so the token is dropped too.
  if (signal?.aborted) return { ok: false, error: "Wardrune locked during the request" };
  const lease = issued ? { client: issued } : {};
  // Every live derived token too, so a reply echoing one can't leak it.
  const known = [credential, ...live(), ...derived()];
  const clean = (text: string) =>
    known.reduce((out, { name, secret }) => redact(out, name, secret), text);
  if (result.code !== 0) {
    return {
      ok: false,
      error: clean(result.stderr.trim() || `curl exited ${result.code}`),
      ...lease,
    };
  }
  const cut = result.stdout.lastIndexOf("\n");
  const status = Number(result.stdout.slice(cut + 1));
  const body = result.stdout.slice(0, Math.max(cut, 0));
  let output = clean(body);
  const kept: string[] = [];
  for (const field of credential.returns ?? []) {
    const value = replyField(body, field);
    if (value === undefined || value === null) continue; // missing: nothing to keep or hide
    const name = `${credential.name}.${field}`;
    for (const copy of Array.isArray(value) ? value : [])
      output = redact(output, name, String(copy));
    if (typeof value === "string" && value) {
      output = redact(output, name, value);
      if (value.length >= MIN_SECRET_LENGTH && !/[\r\n]/.test(value)) {
        keep?.({
          id: `${credential.id}#${field}`,
          name,
          origin: credential.origin,
          secret: value,
          ...(credential.methods ? { methods: credential.methods } : {}),
          ...(credential.paths ? { paths: credential.paths } : {}),
        });
        kept.push(name);
      }
    }
    // Not a string, or an escape the redaction missed: the agent gets no body at all.
    if (
      replyField(output, field) !== undefined &&
      replyField(output, field) !== `[redacted:${name}]`
    ) {
      return {
        ok: true,
        status,
        output: `[withheld: ${name} could not be redacted]`,
        ...lease,
        ...(kept.length ? { derived: kept } : {}),
      };
    }
  }
  if (Buffer.byteLength(output) > MAX_OUTPUT_BYTES) {
    output = `${Buffer.from(output).subarray(0, MAX_OUTPUT_BYTES).toString("utf8")}\n[truncated]`;
  }
  return { ok: true, status, output, ...lease, ...(kept.length ? { derived: kept } : {}) };
}

/** curl as a child process; the agent never sees its argv, env or stdin. */
export function runCurl(args: string[], stdin: string, signal?: AbortSignal): Promise<CurlResult> {
  return new Promise((resolve) => {
    const child = spawn("curl", args, { stdio: ["pipe", "pipe", "pipe"], signal });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    // ponytail: unbounded until curl exits; --max-time caps how long it can grow.
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => err.push(chunk));
    child.on("error", (error) =>
      resolve({
        code: null,
        stdout: "",
        stderr: error.name === "AbortError" ? "aborted" : "curl is not installed",
      }),
    );
    child.stdin.on("error", () => {}); // curl killed before reading stdin
    child.on("close", (code) =>
      resolve({
        code,
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8"),
      }),
    );
    child.stdin.end(stdin);
  });
}
