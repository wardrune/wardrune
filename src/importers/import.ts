import { readFile } from "node:fs/promises";
import { parseEnv } from "node:util";
import { inflateRawSync } from "node:zlib";
import { AGENT_TAG, MIN_SECRET_LENGTH } from "../agentBroker.js";
import { originKey } from "../fillMatch.js";
import type { EntryFields, EntryType, VaultEntry } from "../types.js";
import { WARDRUNE_EXPORT_FORMAT, WARDRUNE_EXPORT_VERSION, normalizeEntry } from "../vault.js";
import { isSiteKey } from "../sites.js";
import { parseTotp } from "../totp.js";
import { parseTags } from "../tags.js";

export class ImportReadError extends Error {
  constructor() {
    super("Could not read import file");
    this.name = "ImportReadError";
  }
}

export class ImportWriteError extends Error {
  constructor() {
    super("Could not save import. Vault unchanged.");
    this.name = "ImportWriteError";
  }
}

export class ImportFormatError extends Error {
  constructor(
    message = "Invalid import format. Use a Wardrune export, a supported password manager or browser export, or CSV with name, username, password, url, notes columns.",
  ) {
    super(message);
    this.name = "ImportFormatError";
  }
}

export type ImportItem = { row: number; fields: EntryFields; pinned?: boolean };
export type ImportIssue = { row: number; reason: string };
export type ParsedImport = { items: ImportItem[]; skipped: ImportIssue[] };
export type ImportPreview = {
  counts: Record<EntryType, number>;
  total: number;
  skipped: ImportIssue[];
  duplicates: number[];
  /** Share bundles only: the verified sender, `name (fingerprint)`. */
  from?: string;
};

/** CSV records (header is row 1); quoted commas, escaped quotes and newlines are preserved. */
function csvRecords(raw: string): string[][] {
  const records: string[][] = [];
  let record: string[] = [];
  let value = "";
  let quoted = false;
  let closed = false;
  const field = () => {
    record.push(value);
    value = "";
    closed = false;
  };
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quoted) {
      if (ch === '"') {
        if (raw[i + 1] === '"') {
          value += '"';
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      } else value += ch;
    } else if (ch === ",") field();
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && raw[i + 1] === "\n") i++;
      field();
      records.push(record);
      record = [];
    } else if (ch === '"' && !value && !closed) quoted = true;
    else {
      if (closed || ch === '"') throw new ImportFormatError();
      value += ch;
    }
  }
  if (quoted) throw new ImportFormatError();
  if (value || record.length || closed) {
    field();
    records.push(record);
  }
  return records;
}

/** One source item before validation; every importer funnels through `pushItem`. */
type SourceItem = {
  kind?: "login" | "note";
  skip?: string;
  name?: string;
  username?: string;
  password?: string;
  url?: string;
  notes?: string;
  totp?: string;
  tags?: string[];
  pinned?: boolean;
  /** Custom fields and extra URLs, kept as `label: value` lines in notes. */
  extra?: [string, string][];
};

function hostOf(url: string | undefined): string {
  try {
    return url ? new URL(url).hostname : "";
  } catch {
    return url?.trim() ?? "";
  }
}

function pushItem(result: ParsedImport, row: number, src: SourceItem): void {
  if (src.skip) {
    result.skipped.push({ row, reason: src.skip });
    return;
  }
  const name = src.name?.trim() || hostOf(src.url);
  const totp = src.totp?.trim();
  const keepTotp = totp && parseTotp(totp) ? totp : undefined;
  const extra = [...(src.extra ?? []), ...(totp && !keepTotp ? [["TOTP", totp]] : [])]
    .filter(([, value]) => value.trim())
    .map(([label, value]) => `${label}: ${value}`);
  const notes = [src.notes ?? "", ...extra].filter(Boolean).join("\n");
  const tags = parseTags((src.tags ?? []).join(","));
  const meta = tags.length ? { tags } : {};
  const pinned = src.pinned ? { pinned: true } : {};
  if (!name) result.skipped.push({ row, reason: "Missing name" });
  else if (src.kind !== "note" && src.password)
    result.items.push({
      row,
      fields: {
        type: "password",
        name,
        username: src.username ?? "",
        password: src.password,
        url: src.url ?? "",
        ...(notes ? { notes } : {}),
        ...(keepTotp ? { totp: keepTotp } : {}),
        ...meta,
      },
      ...pinned,
    });
  else if (notes.trim())
    result.items.push({ row, fields: { type: "note", name, body: notes, ...meta }, ...pinned });
  else result.skipped.push({ row, reason: "No password or notes" });
}

const truthy = (value: string | undefined) => /^(1|true|yes)$/i.test(value?.trim() ?? "");
const RECYCLE_BIN = "Recycle Bin"; // ponytail: matched by name, not KeePass's RecycleBinUUID

/** Header sets we recognize: generic, Bitwarden, 1Password, KeePassXC, Chrome/Edge, Firefox, Safari. */
const CSV_SIGNATURES = [
  ["name", "username", "password", "url", "notes"],
  ["name", "login_username", "login_password", "login_uri"],
  ["title", "url", "username", "password"],
  ["title", "website", "username", "password"],
  ["group", "title", "username", "password", "url", "notes"],
  ["name", "url", "username", "password"],
  ["url", "username", "password", "formactionorigin"],
];
const CSV_ALIASES: Record<string, string[]> = {
  name: ["name", "title"],
  username: ["username", "login_username"],
  password: ["password", "login_password"],
  url: ["url", "login_uri", "website"],
  notes: ["notes", "note"],
  totp: ["totp", "login_totp", "otpauth"],
  fields: ["fields"],
  favorite: ["favorite"],
  type: ["type"],
  tags: ["tags"],
  folder: ["folder"],
  group: ["group"],
};

function parseCsv(raw: string): ParsedImport {
  const [header, ...records] = csvRecords(raw);
  const names = header?.map((name) => name.trim().toLowerCase()) ?? [];
  if (
    !CSV_SIGNATURES.some((set) => set.every((name) => names.includes(name))) ||
    new Set(names).size !== names.length
  ) {
    throw new ImportFormatError();
  }
  const column = Object.fromEntries(
    Object.entries(CSV_ALIASES).map(([key, aliases]) => [
      key,
      names.findIndex((name) => aliases.includes(name)),
    ]),
  );
  const result: ParsedImport = { items: [], skipped: [] };
  records.forEach((record, index) => {
    const row = index + 2;
    if (record.length !== names.length) {
      result.skipped.push({ row, reason: "Wrong number of columns" });
      return;
    }
    const get = (key: string) => (column[key] >= 0 ? record[column[key]] : undefined);
    const type = get("type")?.trim().toLowerCase();
    // KeePassXC groups are paths under the database root; Bitwarden folders may nest with "/".
    const group = get("group")?.split("/").slice(1) ?? [];
    const urlCell = get("url") ?? "";
    // Bitwarden puts several URIs in one cell, comma-separated.
    const [url, ...moreUrls] = names[column.url] === "login_uri" ? urlCell.split(",") : [urlCell];
    pushItem(result, row, {
      kind: type === "note" ? "note" : "login",
      skip:
        type && type !== "login" && type !== "note"
          ? "Unsupported item type"
          : group.includes(RECYCLE_BIN)
            ? "In recycle bin"
            : undefined,
      name: get("name"),
      username: get("username"),
      password: get("password"),
      url,
      notes: [get("notes") ?? "", get("fields") ?? ""].filter((s) => s.trim()).join("\n"),
      totp: get("totp"),
      tags: [...group, ...(get("folder")?.split("/") ?? []), ...(get("tags")?.split(/[,;]/) ?? [])],
      pinned: truthy(get("favorite")),
      extra: moreUrls.map((value) => ["URL", value]),
    });
  });
  return result;
}

function parseJson(raw: string): ParsedImport {
  let file: unknown;
  try {
    file = JSON.parse(raw);
  } catch {
    throw new ImportFormatError();
  }
  if (!file || typeof file !== "object") throw new ImportFormatError();
  const data = file as Record<string, unknown>;
  if (data.encrypted === true) {
    throw new ImportFormatError(
      "Encrypted exports can't be read. Export unencrypted JSON instead.",
    );
  }
  if (data.format === undefined && Array.isArray(data.items)) return parseBitwardenJson(data);
  if (
    data.format !== WARDRUNE_EXPORT_FORMAT ||
    data.version !== WARDRUNE_EXPORT_VERSION ||
    !Array.isArray(data.entries)
  ) {
    throw new ImportFormatError();
  }
  const result: ParsedImport = { items: [], skipped: [] };
  data.entries.forEach((rawEntry: unknown, index: number) => {
    const row = index + 1;
    try {
      if (!rawEntry || typeof rawEntry !== "object") throw new Error();
      const e = rawEntry as Record<string, unknown>;
      const strings = (...keys: string[]) => keys.every((key) => typeof e[key] === "string");
      if (!strings("name") || !(e.name as string).trim()) throw new Error();
      if (e.type === "password") {
        if (
          !strings("username", "password", "url") ||
          !e.password ||
          (e.notes !== undefined && typeof e.notes !== "string") ||
          (e.totp !== undefined && (typeof e.totp !== "string" || !parseTotp(e.totp)))
        )
          throw new Error();
      } else if (e.type === "note") {
        if (!strings("body") || !(e.body as string).trim()) throw new Error();
      } else if (e.type === "apiKey") {
        if (!strings("key", "url") || !e.key) throw new Error();
      } else if (e.type === "bookmark") {
        if (
          !isSiteKey(e.site) ||
          !Array.isArray(e.links) ||
          !e.links.length ||
          !e.links.every((link) => typeof link === "string" && link.trim())
        )
          throw new Error();
      } else throw new Error();
      const { id: _id, createdAt: _created, pinned, ...fields } = normalizeEntry(e);
      result.items.push({ row, fields, ...(pinned ? { pinned } : {}) });
    } catch {
      result.skipped.push({ row, reason: "Invalid or unusable Wardrune entry" });
    }
  });
  return result;
}

type Json = Record<string, unknown>;
const obj = (value: unknown): Json => (value && typeof value === "object" ? (value as Json) : {});
const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const str = (value: unknown): string => (typeof value === "string" ? value : "");

/** Bitwarden unencrypted JSON (personal or organization export). */
function parseBitwardenJson(data: Json): ParsedImport {
  const names = new Map(
    [...arr(data.folders), ...arr(data.collections)].map((f) => [str(obj(f).id), str(obj(f).name)]),
  );
  const result: ParsedImport = { items: [], skipped: [] };
  arr(data.items).forEach((raw, index) => {
    const item = obj(raw);
    const login = obj(item.login);
    const [url, ...moreUrls] = arr(login.uris).map((u) => str(obj(u).uri));
    pushItem(result, index + 1, {
      kind: item.type === 2 ? "note" : "login",
      skip: item.type === 1 || item.type === 2 ? undefined : "Unsupported item type",
      name: str(item.name),
      username: str(login.username),
      password: str(login.password),
      url,
      notes: str(item.notes),
      totp: str(login.totp),
      tags: [str(item.folderId), ...arr(item.collectionIds).map(str)]
        .map((id) => names.get(id) ?? "")
        .flatMap((name) => name.split("/")),
      pinned: item.favorite === true,
      extra: [
        ...moreUrls.map((value): [string, string] => ["URL", value]),
        ...arr(item.fields).map((f): [string, string] => [str(obj(f).name), str(obj(f).value)]),
      ],
    });
  });
  return result;
}

type XmlNode = { name: string; children: XmlNode[]; text: string };
const XML_TOKEN =
  /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([\w:.-]+)(?:"[^"]*"|'[^']*'|[^>"'])*?(\/?)>|([^<]+)/y;
const XML_ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

/** Enough XML for KeePass exports: elements and text. No DTDs, nothing external. */
function parseXml(raw: string): XmlNode {
  const root: XmlNode = { name: "", children: [], text: "" };
  const stack = [root];
  XML_TOKEN.lastIndex = 0;
  while (XML_TOKEN.lastIndex < raw.length) {
    const m = XML_TOKEN.exec(raw);
    if (!m) throw new ImportFormatError();
    const [, cdata, closing, tag, selfClosing, text] = m;
    const top = stack[stack.length - 1];
    if (cdata !== undefined) top.text += cdata;
    else if (text !== undefined)
      top.text += text.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (entity, code: string) => {
        if (code[0] !== "#") return XML_ENTITIES[code] ?? entity;
        const point =
          code[1].toLowerCase() === "x"
            ? Number.parseInt(code.slice(2), 16)
            : Number(code.slice(1));
        return point <= 0x10ffff ? String.fromCodePoint(point) : entity;
      });
    else if (closing) {
      if (stack.length < 2 || top.name !== tag) throw new ImportFormatError();
      stack.pop();
    } else if (tag) {
      const node: XmlNode = { name: tag, children: [], text: "" };
      top.children.push(node);
      if (!selfClosing) stack.push(node);
    }
  }
  if (stack.length !== 1) throw new ImportFormatError();
  return root;
}

const child = (node: XmlNode | undefined, name: string) =>
  node?.children.find((c) => c.name === name);
const children = (node: XmlNode, name: string) => node.children.filter((c) => c.name === name);

/** KeePass 2 XML export (KeePass or KeePassXC). History versions are ignored. */
function parseKeePassXml(raw: string): ParsedImport {
  const root = child(child(parseXml(raw), "KeePassFile"), "Root");
  const top = child(root, "Group");
  if (!top) throw new ImportFormatError();
  const result: ParsedImport = { items: [], skipped: [] };
  let row = 0;
  const walk = (group: XmlNode, path: string[]) => {
    for (const entry of children(group, "Entry")) {
      const strings = new Map(
        children(entry, "String").map((s) => [
          child(s, "Key")?.text ?? "",
          child(s, "Value")?.text ?? "",
        ]),
      );
      const take = (key: string) => {
        const value = strings.get(key);
        strings.delete(key);
        return value;
      };
      pushItem(result, ++row, {
        skip: path.includes(RECYCLE_BIN) ? "In recycle bin" : undefined,
        name: take("Title"),
        username: take("UserName"),
        password: take("Password"),
        url: take("URL"),
        notes: take("Notes"),
        totp: take("otp") ?? take("TimeOtp-Secret-Base32"),
        tags: [...path, ...(child(entry, "Tags")?.text.split(/[,;]/) ?? [])],
        extra: [...strings],
      });
    }
    for (const sub of children(group, "Group"))
      walk(sub, [...path, child(sub, "Name")?.text ?? ""]);
  };
  walk(top, []);
  return result;
}

export function parseImport(raw: string): ParsedImport {
  const source = raw.replace(/^\uFEFF/, "");
  const first = source.trimStart()[0];
  if (first === "<") return parseKeePassXml(source.trim());
  return first === "{" || first === "[" ? parseJson(source) : parseCsv(source);
}

/** Pull one file out of a zip (stored or deflated). ponytail: no Zip64, fine for 1PUX sizes. */
function unzipFile(zip: Buffer, wanted: string): Buffer {
  const end = zip.lastIndexOf(Buffer.from("PK\x05\x06", "latin1"));
  if (end < 0) throw new ImportFormatError();
  let p = zip.readUInt32LE(end + 16);
  for (let i = zip.readUInt16LE(end + 10); i > 0; i--) {
    if (zip.readUInt32LE(p) !== 0x02014b50) break;
    const nameLength = zip.readUInt16LE(p + 28);
    if (zip.toString("utf8", p + 46, p + 46 + nameLength) === wanted) {
      const method = zip.readUInt16LE(p + 10);
      const local = zip.readUInt32LE(p + 42);
      const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
      const data = zip.subarray(start, start + zip.readUInt32LE(p + 20));
      if (method === 0) return data;
      if (method === 8) return inflateRawSync(data, { maxOutputLength: MAX_1PUX_DATA });
      break;
    }
    p += 46 + nameLength + zip.readUInt16LE(p + 30) + zip.readUInt16LE(p + 32);
  }
  throw new ImportFormatError();
}

const MAX_1PUX_DATA = 64 * 1024 * 1024;
const ONEPASSWORD_KINDS: Record<string, "login" | "note"> = {
  "001": "login",
  "003": "note",
  "005": "login",
};

/** 1Password 1PUX: a zip holding `export.data` (JSON). Attachments are not imported. */
function parse1pux(zip: Buffer): ParsedImport {
  let data: Json;
  try {
    data = obj(
      JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(unzipFile(zip, "export.data"))),
    );
  } catch {
    throw new ImportFormatError();
  }
  const result: ParsedImport = { items: [], skipped: [] };
  let row = 0;
  for (const account of arr(data.accounts))
    for (const vault of arr(obj(account).vaults))
      for (const raw of arr(obj(vault).items)) {
        const item = obj(raw);
        const overview = obj(item.overview);
        const details = obj(item.details);
        const loginField = (designation: string) =>
          str(
            arr(details.loginFields)
              .map(obj)
              .find((f) => f.designation === designation)?.value,
          );
        let totp = "";
        const extra: [string, string][] = [];
        for (const section of arr(details.sections))
          for (const raw of arr(obj(section).fields)) {
            const field = obj(raw);
            const value = obj(field.value);
            if (typeof value.totp === "string" && !totp) totp = value.totp;
            else {
              const text = Object.values(value).find((v) => typeof v === "string");
              if (text) extra.push([str(field.title) || "Field", text]);
            }
          }
        const kind = ONEPASSWORD_KINDS[str(item.categoryUuid)];
        pushItem(result, ++row, {
          kind,
          skip: kind ? undefined : "Unsupported item type",
          name: str(overview.title),
          username: loginField("username"),
          password: loginField("password") || str(details.password),
          url: str(overview.url),
          notes: str(details.notesPlain),
          totp,
          tags: [str(obj(obj(vault).attrs).name), ...arr(overview.tags).map(str)],
          pinned: Number(item.favIndex) > 0,
          extra,
        });
      }
  return result;
}

export async function readImport(srcPath: string): Promise<ParsedImport> {
  let bytes: Buffer;
  try {
    bytes = await readFile(srcPath);
  } catch {
    throw new ImportReadError();
  }
  if (bytes.subarray(0, 4).toString("latin1") === "PK\x03\x04") {
    try {
      return parse1pux(bytes);
    } catch {
      throw new ImportFormatError(); // also covers truncated zips (RangeError)
    }
  }
  let raw: string;
  try {
    raw = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new ImportFormatError();
  }
  return parseImport(raw);
}

/** Only row numbers and fixed text leave this boundary, never source values. */
export function previewImport(parsed: ParsedImport, existing: VaultEntry[]): ImportPreview {
  const key = (e: EntryFields) => JSON.stringify([e.name, e.type === "password" ? e.username : ""]);
  const seen = new Set(existing.map(key));
  const counts: Record<EntryType, number> = { password: 0, apiKey: 0, note: 0, bookmark: 0 };
  const duplicates: number[] = [];
  for (const { row, fields } of parsed.items) {
    counts[fields.type]++;
    if (seen.has(key(fields))) duplicates.push(row);
    seen.add(key(fields));
  }
  return { counts, total: parsed.items.length, skipped: parsed.skipped, duplicates };
}

export function importSummary(preview: ImportPreview): string[] {
  return [
    ...(preview.from ? [`Signed by ${preview.from}.`] : []),
    `Add ${preview.total} entries: ${preview.counts.password} passwords, ${preview.counts.apiKey} API keys, ${preview.counts.note} notes, ${preview.counts.bookmark} bookmarks.`,
    `Skip ${preview.skipped.length} rows. Possible duplicates: ${preview.duplicates.length} (will also be added).`,
    ...preview.skipped.map(({ row, reason }) => `Row ${row}: skipped — ${reason}`),
    ...preview.duplicates.map((row) => `Row ${row}: possible duplicate (same name and username)`),
  ];
}

/** One `.env` key; `row` is its last line, the one `parseEnv` keeps. */
export type DotenvKey = { row: number; name: string; value: string };

/** `.env` keys in file order (TIM-180). Parsed by Node's own `util.parseEnv`. */
export function dotenvKeys(raw: string): DotenvKey[] {
  const lines = raw.split(/\r?\n/);
  const keys = Object.entries(parseEnv(raw)).map(([name, value = ""]) => {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const line = new RegExp(`^\\s*(?:export\\s+)?${escaped}\\s*=`);
    let row = lines.length;
    while (row > 0 && !line.test(lines[row - 1])) row--;
    return { row, name, value };
  });
  return keys.sort((a, b) => a.row - b.row); // parseEnv's own order isn't the file's
}

/** `agent`-tagged API keys for keys given an origin; the rest are skipped. */
export function dotenvImport(
  keys: DotenvKey[],
  originFor: (name: string) => string | undefined,
  taken: ReadonlySet<string> = new Set(),
): ParsedImport {
  const result: ParsedImport = { items: [], skipped: [] };
  for (const { row, name, value } of keys) {
    const url = originFor(name);
    if (!value) result.skipped.push({ row, reason: "Empty value" });
    else if (value.length < MIN_SECRET_LENGTH)
      result.skipped.push({ row, reason: `Shorter than ${MIN_SECRET_LENGTH} characters` });
    else if (taken.has(name))
      result.skipped.push({ row, reason: "An agent credential with this name exists" });
    else if (!url) result.skipped.push({ row, reason: "No origin" });
    else
      result.items.push({
        row,
        fields: { type: "apiKey", name, key: value, url, tags: [AGENT_TAG] },
      });
  }
  return result;
}

/** An https origin from `api.example.com` or `https://api.example.com/`, else null. */
export function agentOrigin(input: string): string | null {
  const trimmed = input.trim();
  const origin = originKey(trimmed);
  if (!origin?.startsWith("https://")) return null;
  const url = new URL(/^https:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  return url.pathname === "/" && !url.search && !url.hash && !url.username && !url.password
    ? origin
    : null;
}
