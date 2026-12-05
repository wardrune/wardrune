import type { VaultEntry } from "../types.js";
import {
  ExportReadError,
  VaultCorruptError,
  WARDRUNE_EXPORT_FORMAT,
  WARDRUNE_EXPORT_VERSION,
  normalizeEntry,
} from "../vault.js";

/**
 * Read a Wardrune plaintext export back into entries.
 * Import (TIM-45) starts from this format; other managers are separate parsers.
 */
export function parseWardruneExport(raw: string): VaultEntry[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ExportReadError();
  }
  if (!parsed || typeof parsed !== "object") {
    throw new ExportReadError();
  }
  const file = parsed as Record<string, unknown>;
  if (
    file.format !== WARDRUNE_EXPORT_FORMAT ||
    file.version !== WARDRUNE_EXPORT_VERSION ||
    !Array.isArray(file.entries)
  ) {
    throw new ExportReadError();
  }
  try {
    return file.entries.map((entry) => normalizeEntry(entry));
  } catch (err) {
    if (err instanceof VaultCorruptError) {
      throw new ExportReadError();
    }
    throw err;
  }
}
