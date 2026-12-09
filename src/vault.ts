import {
  mkdir,
  readFile,
  chmod,
  copyFile,
  open,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import { isDeepStrictEqual } from "node:util";
import path from "node:path";
import crypto from "node:crypto";
import type {
  AgentLogItem,
  Attachment,
  EntryFields,
  EntryVersion,
  Factor,
  SessionFactor,
  VaultEntry,
  VaultEnvelope,
  VaultPayload,
  VaultSession,
} from "./types.js";
import { parseSequence } from "./secretSequence.js";
import { parseContacts, parseIdentity } from "./share.js";
import { parseExpiry } from "./health.js";
import { isSiteKey, parseTemplate } from "./sites.js";
import { parseTags } from "./tags.js";
import { challengeResponse } from "./yubikey.js";

type KdfParams = { N: number; r: number; p: number };
/** v1 envelopes carry no params: they were always these. */
const V1_KDF: KdfParams = { N: 2 ** 15, r: 8, p: 1 };
/** New saves (OWASP baseline). */
const CURRENT_KDF: KdfParams = { N: 2 ** 17, r: 8, p: 1 };

/** Vitest only: WARDRUNE_TEST_SCRYPT_N lowers N so the suite stays fast. Ignored elsewhere. */
function currentKdf(): KdfParams {
  if (!process.env.VITEST || !process.env.WARDRUNE_TEST_SCRYPT_N) return CURRENT_KDF;
  const kdf = { ...CURRENT_KDF, N: Number(process.env.WARDRUNE_TEST_SCRYPT_N) };
  return validKdf(kdf) ? kdf : CURRENT_KDF;
}
/** Caps checked before running scrypt, so a tampered file can't ask for gigabytes. */
const MIN_LOG_N = 14;
const MAX_LOG_N = 20;
const MAX_R = 16;
const MAX_P = 4;
/** scrypt uses ~128*N*r bytes; refuse anything over this (4x the current params). */
const MAX_KDF_MEM = 512 * 1024 * 1024;
const KDF_MAXMEM_FLOOR = 256 * 1024 * 1024;
const KEY_LENGTH = 32;
const SALT_LENGTH = 16;
const IV_LENGTH = 12;

export class InvalidMasterPasswordError extends Error {
  constructor() {
    super("Invalid master password");
    this.name = "InvalidMasterPasswordError";
  }
}

export class VaultCorruptError extends Error {
  constructor() {
    super("Vault file is unreadable");
    this.name = "VaultCorruptError";
  }
}

export class EntryNotFoundError extends Error {
  constructor() {
    super("Entry not found");
    this.name = "EntryNotFoundError";
  }
}

export class KeyfileReadError extends Error {
  constructor(message = "Could not read keyfile") {
    super(message);
    this.name = "KeyfileReadError";
  }
}

export class VaultMissingError extends Error {
  constructor() {
    super("No vault found");
    this.name = "VaultMissingError";
  }
}

export class VaultExistsError extends Error {
  constructor() {
    super("Vault already exists");
    this.name = "VaultExistsError";
  }
}

export class VaultAccessError extends Error {
  constructor() {
    super("Cannot read vault file");
    this.name = "VaultAccessError";
  }
}

export class BackupReadError extends Error {
  constructor(message = "Could not read backup file") {
    super(message);
    this.name = "BackupReadError";
  }
}

export class BackupNotFoundError extends BackupReadError {
  constructor(filePath: string) {
    super(`Backup file not found: ${filePath}`);
    this.name = "BackupNotFoundError";
  }
}

export class ExportExistsError extends Error {
  constructor() {
    super("Export file already exists");
    this.name = "ExportExistsError";
  }
}

export class ExportReadError extends Error {
  constructor() {
    super("Export file is unreadable");
    this.name = "ExportReadError";
  }
}

export class ExportTargetError extends Error {
  constructor() {
    super("Choose a path other than the vault file");
    this.name = "ExportTargetError";
  }
}

export class ExportWriteError extends Error {
  constructor() {
    super("Could not write export file");
    this.name = "ExportWriteError";
  }
}

/** Per-file cap; the whole vault is re-encrypted on every save. */
export const MAX_ATTACHMENT_BYTES = 1024 * 1024;

export class AttachmentTooLargeError extends Error {
  constructor() {
    super(`File is larger than ${MAX_ATTACHMENT_BYTES / 1024} KiB`);
    this.name = "AttachmentTooLargeError";
  }
}

export class AttachmentReadError extends Error {
  constructor() {
    super("Could not read file");
    this.name = "AttachmentReadError";
  }
}

export class AttachmentNotFoundError extends Error {
  constructor() {
    super("Attachment not found");
    this.name = "AttachmentNotFoundError";
  }
}

export const WARDRUNE_EXPORT_FORMAT = "wardrune-export";
export const WARDRUNE_EXPORT_VERSION = 1;

export class VaultLockedError extends Error {
  /** Lock file path, so a user can remove it if its owner is truly gone. */
  readonly lockPath?: string;

  constructor(lockPath?: string) {
    super(
      lockPath
        ? `Vault is open in another wardrune process (lock: ${lockPath})`
        : "Vault is open in another wardrune process",
    );
    this.name = "VaultLockedError";
    this.lockPath = lockPath;
  }
}

function errorCode(err: unknown): unknown {
  return typeof err === "object" && err !== null && "code" in err
    ? (err as { code: unknown }).code
    : undefined;
}

export function getVaultDir(): string {
  return process.env.WARDRUNE_HOME ?? path.join(os.homedir(), ".wardrune");
}

export function getVaultPath(): string {
  return path.join(getVaultDir(), "vault.json");
}

export function vaultExists(): boolean {
  return existsSync(getVaultPath());
}

export function defaultBackupPath(): string {
  const date = new Date().toISOString().slice(0, 10);
  return path.join(process.cwd(), `wardrune-vault-${date}.json`);
}

export function defaultExportPath(): string {
  const date = new Date().toISOString().slice(0, 10);
  return path.join(process.cwd(), `wardrune-export-${date}.json`);
}

/** Expand a leading `~` in paths entered in the TUI. */
function expandHomePath(input: string): string {
  if (input === "~") {
    return os.homedir();
  }
  if (input.startsWith("~/")) {
    return path.join(os.homedir(), input.slice(2));
  }
  return input;
}

function parseEnvelope(raw: string): VaultEnvelope {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new VaultCorruptError();
  }
  if (
    !parsed ||
    typeof parsed !== "object" ||
    !("version" in parsed) ||
    !("kdf" in parsed) ||
    !("salt" in parsed) ||
    !("iv" in parsed) ||
    !("authTag" in parsed) ||
    !("data" in parsed)
  ) {
    throw new VaultCorruptError();
  }
  const envelope = parsed as VaultEnvelope;
  if (
    !validVersion(envelope) ||
    envelope.kdf !== "scrypt" ||
    typeof envelope.salt !== "string" ||
    typeof envelope.iv !== "string" ||
    typeof envelope.authTag !== "string" ||
    typeof envelope.data !== "string"
  ) {
    throw new VaultCorruptError();
  }
  return envelope;
}

/** v1, v2 (params bound), or v3 (v2 + second factors, written only while one is on). */
function validVersion(envelope: VaultEnvelope): boolean {
  if (envelope.version === 1) return true;
  if (envelope.version === 2) return validKdf(envelope);
  return envelope.version === 3 && validKdf(envelope) && validFactors(envelope.factors);
}

const FACTORS: Factor[] = ["keyfile", "yubikey"];

/** Non-empty, known names, canonical order: one spelling per set, so the AAD is unique. */
function validFactors(factors: unknown): boolean {
  return (
    Array.isArray(factors) &&
    factors.length > 0 &&
    JSON.stringify(factors) === JSON.stringify(FACTORS.filter((f) => factors.includes(f)))
  );
}

function validKdf({ N, r, p }: KdfParams): boolean {
  return (
    Number.isInteger(N) &&
    N >= 2 ** MIN_LOG_N &&
    N <= 2 ** MAX_LOG_N &&
    (N & (N - 1)) === 0 &&
    Number.isInteger(r) &&
    r >= 1 &&
    r <= MAX_R &&
    Number.isInteger(p) &&
    p >= 1 &&
    p <= MAX_P &&
    128 * N * r <= MAX_KDF_MEM
  );
}

function kdfOf(envelope: VaultEnvelope): KdfParams {
  return envelope.version === 1 ? V1_KDF : { N: envelope.N, r: envelope.r, p: envelope.p };
}

/** Bound into GCM so a changed param, salt or factor list fails authentication. */
function headerAad({ N, r, p }: KdfParams, saltBase64: string, factors?: Factor[]): Buffer {
  const head = `scrypt|${N}|${r}|${p}|${saltBase64}`;
  return Buffer.from(
    factors?.length ? `wardrune|3|${head}|${factors.join(",")}` : `wardrune|2|${head}`,
    "utf8",
  );
}

/**
 * Second factors, KeePassXC style: scrypt input becomes
 * SHA-256(password) ‖ SHA-256(keyfile) ‖ HMAC-SHA1(salt) from the YubiKey.
 * The YubiKey challenge is the salt, so it changes only on change-master.
 */
export type FactorInput = { keyfile?: string; yubikey?: boolean };

async function resolveFactor(input: FactorInput, salt: Buffer): Promise<SessionFactor | undefined> {
  const names: Factor[] = [];
  const parts: Buffer[] = [];
  if (input.keyfile) {
    names.push("keyfile");
    parts.push(
      crypto
        .createHash("sha256")
        .update(await readKeyfile(input.keyfile))
        .digest(),
    );
  }
  if (input.yubikey) {
    names.push("yubikey");
    parts.push(await challengeResponse(salt));
  }
  return names.length ? { names, bytes: Buffer.concat(parts) } : undefined;
}

/** ponytail: raw bytes hashed; KeePassXC's XML/hex keyfile formats aren't parsed. */
async function readKeyfile(keyfilePath: string): Promise<Buffer> {
  let bytes: Buffer;
  try {
    bytes = await readFile(expandHomePath(keyfilePath));
  } catch {
    throw new KeyfileReadError();
  }
  if (bytes.length === 0) throw new KeyfileReadError("Keyfile is empty");
  return bytes;
}

/** Second factors a vault file needs before it can open; [] when none or unreadable. */
export function vaultFactors(): Factor[] {
  try {
    const envelope = parseEnvelope(readFileSync(getVaultPath(), "utf8"));
    return envelope.version === 3 ? envelope.factors : [];
  } catch {
    return [];
  }
}

/** scrypt over the password alone, or over the composite when a factor is on. */
async function deriveMaster(
  password: string,
  factor: SessionFactor | undefined,
  salt: Buffer,
  kdf: KdfParams,
): Promise<Buffer> {
  if (!factor) return deriveKey(password, salt, kdf);
  const input = Buffer.concat([
    crypto.createHash("sha256").update(password, "utf8").digest(),
    factor.bytes,
  ]);
  try {
    return await deriveKey(input, salt, kdf);
  } finally {
    input.fill(0);
  }
}

function deriveKey(
  password: string | Buffer,
  salt: Buffer,
  { N, r, p }: KdfParams,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(
      password,
      salt,
      KEY_LENGTH,
      // scrypt needs ~128*N*r bytes; double it for headroom.
      { N, r, p, maxmem: Math.max(KDF_MAXMEM_FLOOR, 256 * N * r) },
      (err, key) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(key);
      },
    );
  });
}

export async function encryptPayload(
  payload: VaultPayload,
  password: string,
  saltBase64?: string,
): Promise<VaultEnvelope> {
  const salt = saltBase64 ? Buffer.from(saltBase64, "base64") : crypto.randomBytes(SALT_LENGTH);
  const kdf = currentKdf();
  const key = await deriveKey(password, salt, kdf);
  try {
    return sealWithKey(payload, key, kdf, salt);
  } finally {
    key.fill(0);
  }
}

/** Encrypt with an already-derived key: no scrypt, so saves stay fast. */
function sealWithKey(
  payload: VaultPayload,
  key: Buffer,
  kdf: KdfParams,
  salt: Buffer,
  factors?: Factor[],
): VaultEnvelope {
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(headerAad(kdf, salt.toString("base64"), factors));
  const plaintext = Buffer.from(JSON.stringify(payload), "utf8");
  const data = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();

  const body = {
    kdf: "scrypt" as const,
    ...kdf,
    salt: salt.toString("base64"),
    iv: iv.toString("base64"),
    authTag: authTag.toString("base64"),
    data: data.toString("base64"),
  };
  return factors?.length ? { version: 3, factors, ...body } : { version: 2, ...body };
}

/**
 * Replace terminal control characters (C0 except tab/newline, DEL, C1) with U+FFFD.
 * Ink drops most escape sequences itself but passes OSC 8 links, `\r` and `\b`,
 * so imported text could fake a link or overwrite what the screen shows.
 * CRLF and lone CR become newlines first, so Windows-made notes keep their lines.
 */
export function plainText(value: string): string {
  return value.replace(/\r\n?/g, "\n").replace(/[^\P{Cc}\t\n]/gu, "\uFFFD");
}

/** Secrets stay byte-exact; they are cleaned only when shown (`displaySecret`). */
const EXACT_FIELDS = new Set(["password", "key", "totp"]);

/** Clean every top-level text field and string list (name, url, notes, links, tags…). */
function cleanText<T extends object>(entry: T): T {
  return Object.fromEntries(
    Object.entries(entry).map(([field, value]) => {
      if (EXACT_FIELDS.has(field)) return [field, value];
      if (typeof value === "string") return [field, plainText(value)];
      if (Array.isArray(value) && value.every((item) => typeof item === "string")) {
        return [field, value.map(plainText)];
      }
      return [field, value];
    }),
  ) as T;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function tagsFromRaw(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const tags = parseTags(raw.filter((item): item is string => typeof item === "string").join(","));
  return tags.length > 0 ? tags : undefined;
}

function attachmentsFromRaw(raw: unknown): Attachment[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.flatMap((item) => {
    const a = item as Record<string, unknown> | null;
    if (!a || typeof a.data !== "string" || typeof a.name !== "string") {
      return [];
    }
    return [
      {
        id: asString(a.id) || crypto.randomUUID(),
        name: plainText(a.name),
        size: typeof a.size === "number" ? a.size : Buffer.from(a.data, "base64").length,
        addedAt: asString(a.addedAt),
        data: a.data,
      },
    ];
  });
}

/** API key expiry (TIM-182): kept only as a real `YYYY-MM-DD` date. */
function expiryFromRaw(value: unknown): { expiresAt?: string } {
  const expiresAt = typeof value === "string" ? parseExpiry(value) : null;
  return expiresAt ? { expiresAt } : {};
}

function withMeta<T extends object>(entry: T, raw: Record<string, unknown>): T {
  const attachments = attachmentsFromRaw(raw.attachments);
  const base = attachments.length > 0 ? { ...entry, attachments } : entry;
  return cleanText(withPinAndTags(base, raw));
}

function withPinAndTags<T extends object>(entry: T, raw: Record<string, unknown>): T {
  return withAgentLimits(withPinAndTagsOnly(entry, raw), raw);
}

/**
 * Carry the Agent Broker limits (TIM-177) as stored. Never dropped for being odd: a missing list
 * means "any", so an item the broker can't read just matches nothing (deny by default).
 */
function withAgentLimits<T extends object>(entry: T, raw: Record<string, unknown>): T {
  const list = (value: unknown) =>
    Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : null;
  const methods = list(raw.agentMethods)?.map((method) => method.toUpperCase()) ?? null;
  const paths = list(raw.agentPaths);
  const returns = list(raw.agentReturns);
  return {
    ...entry,
    ...(methods ? { agentMethods: methods } : {}),
    ...(paths ? { agentPaths: paths } : {}),
    ...(returns?.length ? { agentReturns: returns } : {}),
  };
}

function withPinAndTagsOnly<T extends object>(entry: T, raw: Record<string, unknown>): T {
  const tags = tagsFromRaw(raw.tags);
  if (raw.pinned === true && tags) {
    return { ...entry, pinned: true, tags };
  }
  if (raw.pinned === true) {
    return { ...entry, pinned: true };
  }
  if (tags) {
    return { ...entry, tags };
  }
  return entry;
}

/** Store tags the same way the form does, and leave the field off when there are none. */
function withStoredTags(fields: EntryFields): EntryFields {
  const { tags: _tags, ...rest } = fields;
  const tags = parseTags((fields.tags ?? []).join(","));
  return cleanText(tags.length > 0 ? { ...rest, tags } : rest);
}

function preservePinned(entry: VaultEntry): Pick<VaultEntry, "pinned"> | Record<string, never> {
  return entry.pinned === true ? { pinned: true } : {};
}

export const PASSWORD_HISTORY_LIMIT = 5;

/** Stamp a changed password and keep the old one in history; keep both as-is otherwise. */
function passwordChange(
  current: VaultEntry,
  fields: EntryFields,
): Pick<VaultEntry, "passwordChangedAt" | "passwordHistory"> {
  if (fields.type !== "password") {
    return {};
  }
  const history = current.passwordHistory ?? [];
  if (current.type !== "password" || current.password !== fields.password) {
    const now = new Date().toISOString();
    const next =
      current.type === "password" && current.password
        ? [{ password: current.password, replacedAt: now }, ...history]
        : history;
    return {
      passwordChangedAt: now,
      ...(next.length > 0 ? { passwordHistory: next.slice(0, PASSWORD_HISTORY_LIMIT) } : {}),
    };
  }
  return {
    ...(current.passwordChangedAt ? { passwordChangedAt: current.passwordChangedAt } : {}),
    ...(history.length > 0 ? { passwordHistory: history } : {}),
  };
}

function historyFromRaw(raw: unknown): Pick<VaultEntry, "passwordHistory"> {
  if (!Array.isArray(raw)) {
    return {};
  }
  const items = raw.flatMap((item) =>
    item && typeof item.password === "string" && typeof item.replacedAt === "string"
      ? [{ password: item.password, replacedAt: item.replacedAt }]
      : [],
  );
  return items.length > 0 ? { passwordHistory: items.slice(0, PASSWORD_HISTORY_LIMIT) } : {};
}

/** Normalize legacy password-only entries and coerce typed fields. */
export function normalizeEntry(raw: unknown): VaultEntry {
  if (!raw || typeof raw !== "object") {
    throw new VaultCorruptError();
  }
  const entry = raw as Record<string, unknown>;
  const id = asString(entry.id);
  const createdAt = asString(entry.createdAt);
  const name = asString(entry.name);
  const type = entry.type;

  if (type === undefined || type === "password") {
    return withMeta(
      {
        type: "password",
        id,
        name,
        username: asString(entry.username),
        password: asString(entry.password),
        ...(typeof entry.notes === "string" && entry.notes ? { notes: entry.notes } : {}),
        url: asString(entry.url),
        ...(typeof entry.totp === "string" && entry.totp ? { totp: entry.totp } : {}),
        createdAt,
        ...(typeof entry.passwordChangedAt === "string" && entry.passwordChangedAt
          ? { passwordChangedAt: entry.passwordChangedAt }
          : {}),
        ...historyFromRaw(entry.passwordHistory),
      },
      entry,
    );
  }
  if (type === "apiKey") {
    return withMeta(
      {
        type: "apiKey",
        id,
        name,
        key: asString(entry.key),
        url: asString(entry.url),
        ...expiryFromRaw(entry.expiresAt),
        createdAt,
      },
      entry,
    );
  }
  if (type === "note") {
    return withMeta(
      {
        type: "note",
        id,
        name,
        body: asString(entry.body),
        createdAt,
      },
      entry,
    );
  }
  if (type === "bookmark") {
    if (!Array.isArray(entry.links)) {
      throw new VaultCorruptError();
    }
    return withMeta(
      {
        type: "bookmark",
        id,
        name,
        site: isSiteKey(entry.site) ? entry.site : "other",
        ...(entry.site === "other" &&
        typeof entry.template === "string" &&
        parseTemplate(entry.template)
          ? { template: entry.template.trim() }
          : {}),
        links: entry.links.filter((link): link is string => typeof link === "string"),
        createdAt,
      },
      entry,
    );
  }
  throw new VaultCorruptError();
}

function normalizePayload(payload: unknown): VaultPayload {
  if (!payload || typeof payload !== "object") {
    throw new VaultCorruptError();
  }
  const entries = (payload as { entries?: unknown }).entries;
  if (!Array.isArray(entries)) {
    throw new VaultCorruptError();
  }
  const secret = (payload as { secret?: unknown }).secret;
  // ponytail: an invalid sequence falls back to the default rather than refusing the vault.
  const sequence = parseSequence((payload as { sequence?: unknown }).sequence);
  const agentLog = parseAgentLog((payload as { agentLog?: unknown }).agentLog);
  const identity = parseIdentity((payload as { identity?: unknown }).identity);
  const contacts = parseContacts((payload as { contacts?: unknown }).contacts);
  const versions = parseVersions((payload as { versions?: unknown }).versions);
  return {
    entries: entries.map(normalizeEntry),
    ...(secret === undefined ? {} : { secret: parseEnvelope(JSON.stringify(secret)) }),
    ...(sequence ? { sequence } : {}),
    ...(agentLog.length > 0 ? { agentLog } : {}),
    ...(identity ? { identity } : {}),
    ...(contacts.length > 0 ? { contacts } : {}),
    ...(versions.length > 0 ? { versions } : {}),
    ...((payload as { plainLook?: unknown }).plainLook === true
      ? { plainLook: true as const }
      : {}),
  };
}

/** Per entry. Older versions, and any past `ENTRY_VERSION_MAX_AGE_MS`, are dropped on save. */
export const ENTRY_VERSION_LIMIT = 10;
export const ENTRY_VERSION_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;

// ponytail: drops malformed versions rather than refusing the vault; entries are what matter.
function parseVersions(raw: unknown): EntryVersion[] {
  if (!Array.isArray(raw)) return [];
  const oldest = Date.now() - ENTRY_VERSION_MAX_AGE_MS;
  return raw.flatMap((item) => {
    if (
      !item ||
      typeof item.savedAt !== "string" ||
      !(Date.parse(item.savedAt) >= oldest) ||
      (item.reason !== "edit" && item.reason !== "delete")
    ) {
      return [];
    }
    try {
      return [{ savedAt: item.savedAt, reason: item.reason, entry: normalizeEntry(item.entry) }];
    } catch {
      return [];
    }
  });
}

/** Put `entry` at the head of the versions, then cap each entry's by count and age. */
function withVersion(
  payload: VaultPayload,
  entry: VaultEntry,
  reason: EntryVersion["reason"],
  now = new Date(),
): VaultPayload {
  const oldest = now.getTime() - ENTRY_VERSION_MAX_AGE_MS;
  const counts = new Map<string, number>();
  const versions = [
    { savedAt: now.toISOString(), reason, entry },
    ...(payload.versions ?? []),
  ].filter((version) => {
    const count = counts.get(version.entry.id) ?? 0;
    counts.set(version.entry.id, count + 1);
    return count < ENTRY_VERSION_LIMIT && Date.parse(version.savedAt) >= oldest;
  });
  return { ...payload, versions };
}

/** Live entries plus every saved version, for scans that must see past secrets too. */
export function entriesWithVersions(payload: VaultPayload): VaultEntry[] {
  return [...payload.entries, ...(payload.versions ?? []).map((version) => version.entry)];
}

/** Saved versions of one entry, newest first. */
export function entryVersions(payload: VaultPayload, id: string): EntryVersion[] {
  return (payload.versions ?? []).filter((version) => version.entry.id === id);
}

/** Newest saved version of each entry that is no longer in the vault. */
export function deletedVersions(payload: VaultPayload): EntryVersion[] {
  const live = new Set(payload.entries.map((entry) => entry.id));
  const seen = new Set<string>();
  return (payload.versions ?? []).filter((version) => {
    const { id } = version.entry;
    if (live.has(id) || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

/** Drop every saved version of one entry (it moved somewhere history must not show). */
export function forgetVersions(session: VaultSession, id: string): VaultSession {
  const versions = (session.payload.versions ?? []).filter((version) => version.entry.id !== id);
  const { versions: _versions, ...payload } = session.payload;
  return { ...session, payload: versions.length > 0 ? { ...payload, versions } : payload };
}

/**
 * Bring a saved version back. A live entry is edited to match it (its own state saved first,
 * `id`, `createdAt`, pin and attachments kept); a deleted one comes back whole.
 */
export function restoreVersion(session: VaultSession, version: EntryVersion): VaultSession {
  if (session.payload.entries.some((entry) => entry.id === version.entry.id)) {
    const {
      id: _id,
      createdAt: _createdAt,
      pinned: _pinned,
      passwordChangedAt: _changedAt,
      passwordHistory: _history,
      attachments: _attachments,
      ...fields
    } = version.entry;
    return updateEntry(session, version.entry.id, fields);
  }
  return {
    ...session,
    payload: { ...session.payload, entries: [...session.payload.entries, version.entry] },
  };
}

export const AGENT_LOG_LIMIT = 500;

// ponytail: drops malformed items rather than refusing the vault; it's a log, not data.
function parseAgentLog(raw: unknown): AgentLogItem[] {
  if (!Array.isArray(raw)) return [];
  const isText = (value: unknown) => typeof value === "string";
  return raw
    .filter(
      (item): item is AgentLogItem =>
        !!item &&
        typeof item === "object" &&
        isText(item.at) &&
        isText(item.name) &&
        isText(item.origin) &&
        isText(item.method) &&
        isText(item.path) &&
        (item.status === null || typeof item.status === "number") &&
        ["prompt", "lease", "denied", "timeout", "blocked"].includes(item.via as string),
    )
    .map(({ at, name, origin, method, path, status, via }) => ({
      at,
      name,
      origin,
      method,
      path,
      status,
      via,
    }))
    .slice(-AGENT_LOG_LIMIT);
}

/** Derived key for the inner envelope; held instead of its passphrase while it is open. */
export type SealKey = Pick<VaultSession, "key" | "kdf" | "salt">;

/**
 * Open the inner envelope and derive the key later seals use (current params, same salt).
 * A missing envelope opens empty under a fresh salt. `stale` means it should be re-sealed now.
 */
export async function openSecret(
  payload: VaultPayload,
  passphrase: string,
): Promise<{ entries: VaultEntry[]; plainLook: boolean; sealKey: SealKey; stale: boolean }> {
  if (!payload.secret) {
    return { entries: [], plainLook: false, sealKey: await newSessionKey(passphrase), stale: true };
  }
  const envelope = payload.secret;
  const opened = await openEnvelope(envelope, passphrase);
  const kdf = currentKdf();
  const entries = opened.payload.entries;
  const plainLook = opened.payload.plainLook === true;
  if (envelope.version === 2 && sameKdf(opened.kdf, kdf)) {
    return {
      entries,
      plainLook,
      sealKey: { key: opened.key, kdf, salt: envelope.salt },
      stale: false,
    };
  }
  opened.key.fill(0);
  const key = await deriveKey(passphrase, Buffer.from(envelope.salt, "base64"), kdf);
  return { entries, plainLook, sealKey: { key, kdf, salt: envelope.salt }, stale: true };
}

/** Re-seal the inner envelope with its open key: no scrypt. */
export function sealSecret(
  payload: VaultPayload,
  entries: VaultEntry[],
  { key, kdf, salt }: SealKey,
  plainLook = false,
): VaultPayload {
  const inner: VaultPayload = plainLook ? { entries, plainLook: true } : { entries };
  return { ...payload, secret: sealWithKey(inner, key, kdf, Buffer.from(salt, "base64")) };
}

export async function decryptPayload(
  envelope: VaultEnvelope,
  password: string,
): Promise<VaultPayload> {
  const { payload, key } = await openEnvelope(envelope, password);
  key.fill(0);
  return payload;
}

/** Decrypt and hand back the derived key; the caller owns (and zeroes) it. */
async function openEnvelope(
  envelope: VaultEnvelope,
  password: string,
  factor?: SessionFactor,
): Promise<{ payload: VaultPayload; key: Buffer; kdf: KdfParams }> {
  if (envelope.kdf !== "scrypt" || !validVersion(envelope)) {
    throw new VaultCorruptError();
  }

  const kdf = kdfOf(envelope);
  const salt = Buffer.from(envelope.salt, "base64");
  const key = await deriveMaster(password, factor, salt, kdf);
  try {
    return { payload: openWithKey(envelope, key, kdf), key, kdf };
  } catch (err) {
    key.fill(0);
    throw err;
  }
}

/** AES-GCM open with a derived key. Wrong key → InvalidMasterPasswordError; damage → VaultCorruptError. */
function openWithKey(envelope: VaultEnvelope, key: Buffer, kdf: KdfParams): VaultPayload {
  let plaintext: Buffer;
  try {
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      key,
      Buffer.from(envelope.iv, "base64"),
    );
    if (envelope.version !== 1) {
      const factors = envelope.version === 3 ? envelope.factors : undefined;
      decipher.setAAD(headerAad(kdf, envelope.salt, factors));
    }
    decipher.setAuthTag(Buffer.from(envelope.authTag, "base64"));
    plaintext = Buffer.concat([
      decipher.update(Buffer.from(envelope.data, "base64")),
      decipher.final(),
    ]);
  } catch {
    throw new InvalidMasterPasswordError();
  }

  // Authenticated, so the key was right: anything wrong past here is damage.
  try {
    return normalizePayload(JSON.parse(plaintext.toString("utf8")));
  } catch {
    throw new VaultCorruptError();
  } finally {
    plaintext.fill(0);
  }
}

/**
 * Entry count of a vault backup, opened with the session's key (no scrypt).
 * A backup from before a master password change throws InvalidMasterPasswordError.
 */
export async function backupEntryCount(file: string, session: VaultSession): Promise<number> {
  const envelope = parseEnvelope(await readFile(file, "utf8"));
  const kdf = kdfOf(envelope);
  if (envelope.salt !== session.salt || !sameKdf(kdf, session.kdf)) {
    throw new InvalidMasterPasswordError();
  }
  return openWithKey(envelope, session.key, kdf).entries.length;
}

function sameKdf(a: KdfParams, b: KdfParams): boolean {
  return a.N === b.N && a.r === b.r && a.p === b.p;
}

/**
 * Write the envelope atomically: temp file in the same dir, fsync, rename over
 * vault.json, fsync the dir. A crash or kill mid-write leaves the old vault.
 */
async function writeEnvelope(envelope: VaultEnvelope): Promise<void> {
  const dir = getVaultDir();
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await chmod(dir, 0o700).catch(() => undefined);
  const file = getVaultPath();
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;

  try {
    const handle = await open(tmp, "wx", 0o600);
    try {
      await handle.writeFile(`${JSON.stringify(envelope, null, 2)}\n`, "utf8");
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(tmp, file);
  } catch (err) {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw err;
  }

  await chmod(file, 0o600).catch(() => undefined);
  const dirHandle = await open(dir, "r").catch(() => null);
  if (dirHandle) {
    await dirHandle.sync().catch(() => undefined);
    await dirHandle.close().catch(() => undefined);
  }
}

/**
 * Derive a session key for `password` under fresh salt and current params.
 * ponytail: the typed password string itself can't be zeroed in JS; only the key can.
 */
async function newSessionKey(
  password: string,
  input: FactorInput = {},
): Promise<Omit<VaultSession, "payload">> {
  const salt = crypto.randomBytes(SALT_LENGTH);
  const kdf = currentKdf();
  const factor = await resolveFactor(input, salt);
  const key = await deriveMaster(password, factor, salt, kdf);
  return { key, kdf, salt: salt.toString("base64"), ...(factor ? { factor } : {}) };
}

export async function createVault(masterPassword: string): Promise<VaultSession> {
  const session: VaultSession = {
    ...(await newSessionKey(masterPassword)),
    payload: { entries: [] },
  };
  await saveVault(session);
  return session;
}

/** `legacy` is true when the file's format or KDF params are older than current: save it once to upgrade. */
export async function loadVault(
  masterPassword: string,
  options: { keyfile?: string } = {},
): Promise<VaultSession & { legacy: boolean }> {
  let raw: string;
  try {
    raw = await readFile(getVaultPath(), "utf8");
  } catch (err) {
    const code = errorCode(err);
    if (code === "ENOENT") {
      throw new VaultMissingError();
    }
    if (code === "EACCES" || code === "EPERM") {
      throw new VaultAccessError();
    }
    throw new VaultCorruptError();
  }

  const envelope = parseEnvelope(raw);
  const salt = Buffer.from(envelope.salt, "base64");
  const needs = envelope.version === 3 ? envelope.factors : [];
  if (needs.includes("keyfile") && !options.keyfile) {
    throw new KeyfileReadError("This vault needs its keyfile");
  }
  const factor = await resolveFactor(
    {
      keyfile: needs.includes("keyfile") ? options.keyfile : undefined,
      yubikey: needs.includes("yubikey"),
    },
    salt,
  );
  const withFactor = factor ? { factor } : {};
  let opened: Awaited<ReturnType<typeof openEnvelope>>;
  try {
    opened = await openEnvelope(envelope, masterPassword, factor);
  } catch (err) {
    factor?.bytes.fill(0);
    throw err;
  }
  const kdf = currentKdf();
  if (envelope.version !== 1 && sameKdf(opened.kdf, kdf)) {
    const { key, payload } = opened;
    return { key, kdf, salt: envelope.salt, payload, ...withFactor, legacy: false };
  }
  // Older file: keep the salt, re-derive under current params for every later save.
  opened.key.fill(0);
  const key = await deriveMaster(masterPassword, factor, salt, kdf);
  return { key, kdf, salt: envelope.salt, payload: opened.payload, ...withFactor, legacy: true };
}

export async function saveVault(session: VaultSession): Promise<void> {
  const salt = Buffer.from(session.salt, "base64");
  await writeEnvelope(
    sealWithKey(session.payload, session.key, session.kdf, salt, session.factor?.names),
  );
}

/** Re-derive from what the user typed and compare keys in constant time. */
/** True when `password` (with the session's second factor) is this vault's master password. */
export async function isMasterPassword(session: VaultSession, password: string): Promise<boolean> {
  try {
    await assertCurrentPassword(session, password);
    return true;
  } catch {
    return false;
  }
}

async function assertCurrentPassword(session: VaultSession, password: string): Promise<void> {
  const salt = Buffer.from(session.salt, "base64");
  const candidate = await deriveMaster(password, session.factor, salt, session.kdf);
  try {
    if (!crypto.timingSafeEqual(candidate, session.key)) throw new InvalidMasterPasswordError();
  } finally {
    candidate.fill(0);
  }
}

/**
 * Re-seal under a new master password and new salt. `factors` is the full new set:
 * adding one writes v3, leaving it empty writes v2 (password only).
 */
export async function changeMasterPassword(
  session: VaultSession,
  currentPassword: string,
  newPassword: string,
  factors: FactorInput = {},
): Promise<VaultSession> {
  if (!newPassword) {
    throw new Error("Master password cannot be empty");
  }
  await assertCurrentPassword(session, currentPassword);

  const next: VaultSession = {
    ...(await newSessionKey(newPassword, factors)),
    payload: session.payload,
  };
  try {
    await saveVault(next);
  } catch (err) {
    next.key.fill(0);
    next.factor?.bytes.fill(0);
    throw err;
  }
  return next;
}

export async function backupVault(destPath: string): Promise<string> {
  if (!vaultExists()) {
    throw new VaultMissingError();
  }
  const dest = path.resolve(expandHomePath(destPath));
  await mkdir(path.dirname(dest), { recursive: true });
  await copyFile(getVaultPath(), dest);
  await chmod(dest, 0o600).catch(() => undefined);
  return dest;
}

/**
 * Write every entry as plaintext JSON (`wardrune-export` version 1).
 * Creates the file with `wx` and mode 0600. An existing file is left untouched
 * unless `force` is set. The master password is checked again and is not written.
 */
export async function exportVault(
  session: VaultSession,
  masterPassword: string,
  destPath: string,
  options: { force?: boolean } = {},
): Promise<string> {
  await assertCurrentPassword(session, masterPassword);
  if (!destPath.trim()) {
    throw new ExportWriteError();
  }
  const dest = path.resolve(destPath);
  if (dest === path.resolve(getVaultPath())) {
    throw new ExportTargetError();
  }

  const body = `${JSON.stringify(
    {
      format: WARDRUNE_EXPORT_FORMAT,
      version: WARDRUNE_EXPORT_VERSION,
      entries: session.payload.entries,
    },
    null,
    2,
  )}\n`;

  await writePrivateFile(dest, body, options.force);
  return dest;
}

/** Create `dest` (mode 0600) with `body`. An existing file is replaced only with `force`. */
async function writePrivateFile(dest: string, body: string, force = false): Promise<void> {
  await mkdir(path.dirname(dest), { recursive: true });
  if (existsSync(dest)) {
    if (!force) {
      throw new ExportExistsError();
    }
    try {
      await rm(dest);
    } catch {
      throw new ExportWriteError();
    }
  }

  let handle: Awaited<ReturnType<typeof open>> | undefined;
  let created = false;
  try {
    handle = await open(dest, "wx", 0o600);
    created = true;
    await handle.writeFile(body, "utf8");
    await handle.sync();
  } catch (err) {
    await handle?.close().catch(() => undefined);
    handle = undefined;
    if (created) {
      await rm(dest, { force: true }).catch(() => undefined);
    }
    if (errorCode(err) === "EEXIST") {
      throw new ExportExistsError();
    }
    throw new ExportWriteError();
  } finally {
    await handle?.close().catch(() => undefined);
  }

  await chmod(dest, 0o600).catch(() => undefined);
}

export const AGENT_LOG_COLUMNS = [
  "at",
  "name",
  "origin",
  "method",
  "path",
  "status",
  "via",
] as const;

/** The Agent activity log as JSON (`wardrune-agent-log` v1) or CSV. Holds no secret values. */
export function agentLogText(log: readonly AgentLogItem[], format: "json" | "csv"): string {
  if (format === "json") {
    return `${JSON.stringify({ format: "wardrune-agent-log", version: 1, items: log }, null, 2)}\n`;
  }
  const cell = (value: string | number | null) => {
    let text = value === null ? "" : String(value);
    // A spreadsheet would run a leading = + - @ as a formula.
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  const rows = log.map((item) => AGENT_LOG_COLUMNS.map((column) => cell(item[column])).join(","));
  return `${[AGENT_LOG_COLUMNS.join(","), ...rows].join("\r\n")}\r\n`;
}

/** Write the main vault's Agent activity log to `destPath` (mode 0600). */
export async function exportAgentLog(
  session: VaultSession,
  destPath: string,
  options: { format: "json" | "csv"; force?: boolean },
): Promise<string> {
  return writeOutsideVault(
    destPath,
    agentLogText(session.payload.agentLog ?? [], options.format),
    options.force,
  );
}

/** Write `body` to `destPath` (`~` expanded, mode 0600), never onto the vault file. */
export async function writeOutsideVault(
  destPath: string,
  body: string,
  force?: boolean,
): Promise<string> {
  const dest = path.resolve(expandHomePath(destPath));
  if (!destPath.trim()) throw new ExportWriteError();
  if (dest === path.resolve(getVaultPath())) throw new ExportTargetError();
  await writePrivateFile(dest, body, force);
  return dest;
}

export async function restoreVault(
  srcPath: string,
  options: { force?: boolean } = {},
): Promise<void> {
  if (vaultExists() && !options.force) {
    throw new VaultExistsError();
  }

  const src = expandHomePath(srcPath);
  let raw: string;
  try {
    raw = await readFile(src, "utf8");
  } catch (err) {
    const code = errorCode(err);
    if (code === "ENOENT" || code === "ENOTDIR") {
      throw new BackupNotFoundError(src);
    }
    throw new BackupReadError();
  }

  await restoreVaultText(raw, options);
}

/** Restore from the vault file's text (a paper copy, TIM-188): same checks as `restoreVault`. */
export async function restoreVaultText(
  raw: string,
  options: { force?: boolean } = {},
): Promise<void> {
  if (vaultExists() && !options.force) {
    throw new VaultExistsError();
  }
  await writeEnvelope(parseEnvelope(raw));
}

export function addEntry(session: VaultSession, fields: EntryFields): VaultSession {
  const entry: VaultEntry = {
    ...withStoredTags(fields),
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
  };
  return {
    ...session,
    payload: { ...session.payload, entries: [...session.payload.entries, entry] },
  };
}

export function updateEntry(session: VaultSession, id: string, fields: EntryFields): VaultSession {
  const index = session.payload.entries.findIndex((entry) => entry.id === id);
  if (index === -1) {
    throw new EntryNotFoundError();
  }
  const current = session.payload.entries[index];
  const entries = session.payload.entries.slice();
  entries[index] = {
    ...withStoredTags(fields),
    id: current.id,
    createdAt: current.createdAt,
    ...preservePinned(current),
    ...passwordChange(current, fields),
    ...(current.attachments ? { attachments: current.attachments } : {}),
  };
  if (isDeepStrictEqual(entries[index], current)) {
    return session;
  }
  // Edits never touch attachments, so the version leaves them out rather than copy them.
  const { attachments: _attachments, ...before } = current;
  return {
    ...session,
    payload: { ...withVersion(session.payload, before, "edit"), entries },
  };
}

export function setEntryPinned(session: VaultSession, id: string, pinned: boolean): VaultSession {
  const index = session.payload.entries.findIndex((entry) => entry.id === id);
  if (index === -1) {
    throw new EntryNotFoundError();
  }
  const current = session.payload.entries[index];
  const entries = session.payload.entries.slice();
  const { pinned: _pinned, ...rest } = current;
  entries[index] = pinned ? { ...rest, pinned: true } : rest;
  return {
    ...session,
    payload: { ...session.payload, entries },
  };
}

export function deleteEntry(session: VaultSession, id: string): VaultSession {
  const index = session.payload.entries.findIndex((entry) => entry.id === id);
  if (index === -1) {
    throw new EntryNotFoundError();
  }
  const entries = session.payload.entries.filter((entry) => entry.id !== id);
  return {
    ...session,
    payload: {
      ...withVersion(session.payload, session.payload.entries[index], "delete"),
      entries,
    },
  };
}

function withAttachments(
  session: VaultSession,
  id: string,
  change: (attachments: Attachment[]) => Attachment[],
): VaultSession {
  const index = session.payload.entries.findIndex((entry) => entry.id === id);
  if (index === -1) {
    throw new EntryNotFoundError();
  }
  const { attachments: current = [], ...rest } = session.payload.entries[index];
  const attachments = change(current);
  const entries = session.payload.entries.slice();
  entries[index] = attachments.length > 0 ? { ...rest, attachments } : rest;
  return { ...session, payload: { ...session.payload, entries } };
}

/** Read a file into an attachment. Rejects anything over `MAX_ATTACHMENT_BYTES`. */
export async function readAttachment(srcPath: string): Promise<Attachment> {
  const src = expandHomePath(srcPath.trim());
  let bytes: Buffer;
  try {
    // ponytail: stat first so a huge file is never read into memory.
    if ((await stat(src)).size > MAX_ATTACHMENT_BYTES) {
      throw new AttachmentTooLargeError();
    }
    bytes = await readFile(src);
  } catch (err) {
    if (err instanceof AttachmentTooLargeError) throw err;
    throw new AttachmentReadError();
  }
  if (bytes.length > MAX_ATTACHMENT_BYTES) {
    throw new AttachmentTooLargeError();
  }
  return {
    id: crypto.randomUUID(),
    name: plainText(path.basename(src)),
    size: bytes.length,
    addedAt: new Date().toISOString(),
    data: bytes.toString("base64"),
  };
}

export function addAttachment(
  session: VaultSession,
  id: string,
  attachment: Attachment,
): VaultSession {
  if (attachment.size > MAX_ATTACHMENT_BYTES) {
    throw new AttachmentTooLargeError();
  }
  return withAttachments(session, id, (list) => [...list, attachment]);
}

export function removeAttachment(
  session: VaultSession,
  id: string,
  attachmentId: string,
): VaultSession {
  return withAttachments(session, id, (list) => {
    if (!list.some((item) => item.id === attachmentId)) {
      throw new AttachmentNotFoundError();
    }
    return list.filter((item) => item.id !== attachmentId);
  });
}

/**
 * Write an attachment out in plaintext: the one explicit export path.
 * Creates the file with `wx` and mode 0600; never overwrites.
 */
export async function writeAttachment(attachment: Attachment, destPath: string): Promise<string> {
  const dest = path.resolve(expandHomePath(destPath.trim()));
  if (!destPath.trim() || dest === path.resolve(getVaultPath())) {
    throw new ExportTargetError();
  }
  await mkdir(path.dirname(dest), { recursive: true });
  try {
    await writeFile(dest, Buffer.from(attachment.data, "base64"), { flag: "wx", mode: 0o600 });
  } catch (err) {
    if (errorCode(err) === "EEXIST") {
      throw new ExportExistsError();
    }
    throw new ExportWriteError();
  }
  return dest;
}

/**
 * Short id of this vault for printed sheets: SHA-256 of the envelope salt, 8 hex.
 * The salt is public and changes only on change-master, so old recovery shares stop matching.
 */
export function vaultFingerprint(salt?: string): string {
  const value = salt ?? readEnvelopeSalt();
  return crypto.createHash("sha256").update(`wardrune-vault|${value}`).digest("hex").slice(0, 8);
}

function readEnvelopeSalt(): string {
  let raw: string;
  try {
    raw = readFileSync(getVaultPath(), "utf8");
  } catch (err) {
    throw errorCode(err) === "ENOENT" ? new VaultMissingError() : new VaultAccessError();
  }
  return parseEnvelope(raw).salt;
}
