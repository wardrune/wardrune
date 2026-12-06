import { readFile } from "node:fs/promises";
import type { EntryFields, EntryType, VaultEntry } from "../types.js";
import { WARDRUNE_EXPORT_FORMAT, WARDRUNE_EXPORT_VERSION, normalizeEntry } from "../vault.js";
import { isSiteKey } from "../sites.js";
import { parseTotp } from "../totp.js";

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
  constructor() {
    super(
      "Invalid import format. Use a Wardrune export or CSV with name, username, password, url, notes columns.",
    );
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

function parseCsv(raw: string): ParsedImport {
  const [header, ...records] = csvRecords(raw);
  const columns = ["name", "username", "password", "url", "notes"];
  const names = header?.map((name) => name.trim().toLowerCase()) ?? [];
  if (columns.some((name) => !names.includes(name)) || new Set(names).size !== names.length) {
    throw new ImportFormatError();
  }
  const result: ParsedImport = { items: [], skipped: [] };
  records.forEach((record, index) => {
    const row = index + 2;
    if (record.length !== names.length) {
      result.skipped.push({ row, reason: "Wrong number of columns" });
      return;
    }
    const get = (name: string) => record[names.indexOf(name)];
    const name = get("name").trim();
    const notes = get("notes");
    if (!name) result.skipped.push({ row, reason: "Missing name" });
    else if (get("password"))
      result.items.push({
        row,
        fields: {
          type: "password",
          name,
          username: get("username"),
          password: get("password"),
          url: get("url"),
          ...(notes ? { notes } : {}),
        },
      });
    else if (notes.trim()) result.items.push({ row, fields: { type: "note", name, body: notes } });
    else result.skipped.push({ row, reason: "No password or notes" });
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

export function parseImport(raw: string): ParsedImport {
  const source = raw.replace(/^\uFEFF/, "");
  const first = source.trimStart()[0];
  return first === "{" || first === "[" ? parseJson(source) : parseCsv(source);
}

export async function readImport(srcPath: string): Promise<ParsedImport> {
  let bytes: Buffer;
  try {
    bytes = await readFile(srcPath);
  } catch {
    throw new ImportReadError();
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
    `Add ${preview.total} entries: ${preview.counts.password} passwords, ${preview.counts.apiKey} API keys, ${preview.counts.note} notes, ${preview.counts.bookmark} bookmarks.`,
    `Skip ${preview.skipped.length} rows. Possible duplicates: ${preview.duplicates.length} (will also be added).`,
    ...preview.skipped.map(({ row, reason }) => `Row ${row}: skipped — ${reason}`),
    ...preview.duplicates.map((row) => `Row ${row}: possible duplicate (same name and username)`),
  ];
}
