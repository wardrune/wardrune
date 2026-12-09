import { execFile } from "node:child_process";
import crypto from "node:crypto";
import { readFile, readdir, stat } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import zlib from "node:zlib";
import qrcode from "qrcode-generator";

/**
 * Paper copy of the encrypted vault file (TIM-188): the file, deflated, as numbered QR parts.
 * Only the envelope is printed; opening it still needs the master password (and any second factor).
 */

const PREFIX = "wrp1";
/** Characters of base64url per QR: about version 22 at level M, 0.85 mm modules at 9 cm. */
export const CHUNK_CHARS = 800;
export const PARTS_PER_PAGE = 4;
/** Above this, `wardrune kit --paper` warns that the copy is a lot of paper. */
export const PAGE_WARNING = 25;

export class PaperPartError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PaperPartError";
  }
}

export class PaperMissingError extends Error {
  constructor(missing: number[], total: number) {
    const list = missing.map((part) => `part ${part} (page ${pageOf(part)})`).join(", ");
    super(`Missing ${missing.length} of ${total} parts: ${list}`);
    this.name = "PaperMissingError";
  }
}

export class PaperHashError extends Error {
  constructor() {
    super("The rebuilt vault file does not match the hash printed on the paper copy");
    this.name = "PaperHashError";
  }
}

export class QrDecodeError extends Error {
  constructor(message = "Reading QR codes from images needs macOS. Pass a text file instead.") {
    super(message);
    this.name = "QrDecodeError";
  }
}

export function pageOf(part: number): number {
  return Math.ceil(part / PARTS_PER_PAGE);
}

function sha256(data: string | Buffer): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

/** `wrp1:i/n:<file hash, 16 hex>:<part check, 8 hex>:<base64url>` */
export function paperParts(file: Buffer): { parts: string[]; hash: string } {
  const hash = sha256(file);
  const data = zlib.deflateRawSync(file, { level: 9 }).toString("base64url");
  const total = Math.max(1, Math.ceil(data.length / CHUNK_CHARS));
  const id = hash.slice(0, 16);
  const parts = Array.from({ length: total }, (_, i) => {
    const head = `${i + 1}/${total}:${id}`;
    const body = data.slice(i * CHUNK_CHARS, (i + 1) * CHUNK_CHARS);
    return `${PREFIX}:${head}:${sha256(`${head}:${body}`).slice(0, 8)}:${body}`;
  });
  return { parts, hash };
}

type Part = { index: number; total: number; id: string; body: string };

/** null: not a paper part. `damaged`: starts like one but fails to parse or its check (0 = number unreadable). */
function parsePart(input: string): Part | { damaged: number } | null {
  const text = input.replace(/\s+/g, "");
  if (!text.startsWith(`${PREFIX}:`)) return null;
  const damaged = { damaged: Number(/^wrp1:(\d+)\//.exec(text)?.[1] ?? 0) };
  const match = /^wrp1:(\d+)\/(\d+):([0-9a-f]{16}):([0-9a-f]{8}):([A-Za-z0-9_-]+)$/.exec(text);
  if (!match) return damaged;
  const [, i, n, id, check, body] = match;
  const index = Number(i);
  const total = Number(n);
  if (index < 1 || index > total) return damaged;
  if (sha256(`${index}/${total}:${id}:${body}`).slice(0, 8) !== check) return damaged;
  return { index, total, id, body };
}

function damagedError(numbers: readonly number[]): PaperPartError {
  const known = numbers.filter(Boolean);
  return new PaperPartError(
    known.length
      ? `Damaged: ${known.map((part) => `part ${part} (page ${pageOf(part)})`).join(", ")}. Scan those pages again`
      : "A code was read but is damaged. Scan the pages again",
  );
}

/** Rebuild the vault file from scanned parts in any order; duplicates are fine, other text is skipped. */
export function rebuildFromParts(texts: readonly string[]): Buffer {
  const parts = new Map<number, Part>();
  const damaged = new Set<number>();
  let first: Part | undefined;
  for (const text of texts) {
    const part = parsePart(text);
    if (!part) continue;
    if ("damaged" in part) {
      damaged.add(part.damaged);
      continue;
    }
    first ??= part;
    if (part.id !== first.id || part.total !== first.total) {
      throw new PaperPartError(
        `Part ${part.index} (page ${pageOf(part.index)}) is from a different paper copy`,
      );
    }
    parts.set(part.index, part);
  }
  if (!first && damaged.size) throw damagedError([...damaged]);
  if (!first) throw new PaperPartError("No Wardrune paper copy parts found");
  const missing = Array.from({ length: first.total }, (_, i) => i + 1).filter(
    (index) => !parts.has(index),
  );
  // A damaged read only matters when no good copy of that part came in.
  const lost = missing.filter((index) => damaged.has(index));
  if (lost.length) throw damagedError(lost);
  if (missing.length) throw new PaperMissingError(missing, first.total);
  const data = [...parts.values()]
    .sort((a, b) => a.index - b.index)
    .map(({ body }) => body)
    .join("");
  let file: Buffer;
  try {
    file = zlib.inflateRawSync(Buffer.from(data, "base64url"));
  } catch {
    throw new PaperHashError();
  }
  if (sha256(file).slice(0, 16) !== first.id) throw new PaperHashError();
  return file;
}

function escapeHtml(text: string): string {
  return text.replace(
    /[&<>"]/g,
    (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch] ?? ch,
  );
}

/** Printable HTML: PARTS_PER_PAGE QR codes a page, each captioned, plus a restore guide. */
export function paperHtml(
  file: Buffer,
  options: { fingerprint: string; factors: readonly string[]; now?: Date },
): { html: string; pages: number; parts: number } {
  const { parts, hash } = paperParts(file);
  const date = (options.now ?? new Date()).toISOString().slice(0, 10);
  const pages = pageOf(parts.length);
  const header = (page: string) =>
    `<header><b>Wardrune paper vault copy</b> · page ${page} · vault ${options.fingerprint} · ${date}</header>`;
  const sheets: string[] = [];
  for (let page = 1; page <= pages; page++) {
    const cells = parts
      .slice((page - 1) * PARTS_PER_PAGE, page * PARTS_PER_PAGE)
      .map((text, i) => {
        const qr = qrcode(0, "M");
        qr.addData(text, "Byte");
        qr.make();
        const index = (page - 1) * PARTS_PER_PAGE + i + 1;
        return `<figure>${qr.createSvgTag({ margin: 4, scalable: true })}<figcaption>Part ${index} of ${parts.length}</figcaption></figure>`;
      })
      .join("");
    sheets.push(
      `<section>${header(`${page} of ${pages + 1}`)}<div class="grid">${cells}</div></section>`,
    );
  }
  const needs = options.factors.length
    ? `<p><b>This vault also needs its ${escapeHtml(options.factors.join(" and "))}.</b> The paper copy and the master password alone won't open it.</p>`
    : "";
  const guide = `<section class="guide">${header(`${pages + 1} of ${pages + 1}, restore guide`)}
<h1>Restoring this paper copy</h1>
<p>These pages hold the <b>encrypted</b> Wardrune vault file, as ${parts.length} QR codes on pages 1 to ${pages}. They contain no password. Opening the vault still needs the master password.</p>
${needs}
<ol>
<li>Install Node.js 22 or newer, then Wardrune, on a Mac.</li>
<li>Scan or photograph every page (any order, a few codes per photo is fine) into one folder.</li>
<li>Run <code>wardrune restore --paper &lt;folder&gt;</code> (add <code>--force</code> to replace a vault). It reads every code, says which parts are missing or damaged, and checks the whole file against the hash below.</li>
<li>No Mac? Scan each code with any QR app, put each text on its own line in a .txt file, and run <code>wardrune restore --paper codes.txt</code>.</li>
<li>Run <code>wardrune</code> and unlock with the master password.</li>
</ol>
<p>Vault fingerprint: <code>${options.fingerprint}</code><br>Printed: ${date}<br>Whole-file SHA-256:<br><code>${hash}</code></p>
</section>`;
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Wardrune paper vault copy ${options.fingerprint} ${date}</title>
<style>
@page { size: auto; margin: 12mm; }
body { font: 11pt system-ui, sans-serif; color: #000; background: #fff; margin: 0; }
section { break-after: page; }
header { font-size: 9pt; border-bottom: 1px solid #000; padding-bottom: 2mm; margin-bottom: 4mm; }
.grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6mm; }
figure { margin: 0; text-align: center; }
figure svg { width: 85mm; height: 85mm; }
figcaption { font-size: 10pt; }
code { word-break: break-all; }
</style></head><body>
${sheets.join("\n")}
${guide}
</body></html>
`;
  return { html, pages: pages + 1, parts: parts.length };
}

const IMAGE = /\.(png|jpe?g|heic|heif|gif|tiff?|bmp|webp)$/i;

// Vision's barcode reader through JXA: ships with macOS, nothing to install or compile.
// (CoreImage's CIDetector missed codes on pages that hold four.)
const DECODE_SCRIPT = `ObjC.import("Vision");
function run(argv) {
  const out = [];
  for (const file of argv) {
    const request = $.VNDetectBarcodesRequest.alloc.init;
    const handler = $.VNImageRequestHandler.alloc.initWithURLOptions($.NSURL.fileURLWithPath(file), $());
    if (!handler.performRequestsError($([request]), null)) continue;
    const found = request.results;
    for (let i = 0; i < found.count; i++) {
      const text = found.objectAtIndex(i).payloadStringValue;
      if (text && !text.isNil()) out.push(text.js);
    }
  }
  return out.join("\\n");
}`;

/** QR texts from images (macOS) or lines of a text file; a folder means every file in it. */
export async function readPaperInput(input: string): Promise<string[]> {
  const info = await stat(input).catch(() => {
    throw new PaperPartError(`Can't read ${input}`);
  });
  const files = info.isDirectory()
    ? (await readdir(input)).sort().map((name) => path.join(input, name))
    : [input];
  const images = files.filter((file) => IMAGE.test(file));
  const texts = files.filter(
    (file) => !IMAGE.test(file) && (!info.isDirectory() || /\.txt$/i.test(file)),
  );
  const lines: string[] = [];
  for (const file of texts) {
    lines.push(...(await readFile(file, "utf8")).split(/\r?\n/));
  }
  if (images.length) lines.push(...(await decodeQrImages(images)));
  return lines;
}

async function decodeQrImages(files: readonly string[]): Promise<string[]> {
  if (process.platform !== "darwin") throw new QrDecodeError();
  try {
    const { stdout } = await promisify(execFile)(
      "osascript",
      ["-l", "JavaScript", "-e", DECODE_SCRIPT, ...files],
      { maxBuffer: 64 * 1024 * 1024 },
    );
    return stdout.split("\n");
  } catch {
    throw new QrDecodeError("macOS could not read the images");
  }
}
