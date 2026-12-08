import { useRef, useState } from "react";
import { Box, Text } from "ink";
import { useInput } from "./useInput.js";
import { ImportFormatError, type ImportPreview, importSummary } from "../importers/import.js";
import { Action } from "./Action.js";
import { Busy, Frame } from "./Frame.js";
import { Field, TextInput } from "./TextInput.js";
import { useTerminalSize } from "./useTerminalSize.js";
import { fitRows } from "./list.js";
import { theme } from "./theme.js";

export function Import({
  onPreview,
  onImport,
  onCancel,
}: {
  onPreview: (path: string) => Promise<ImportPreview>;
  onImport: (preview: ImportPreview) => Promise<void>;
  onCancel: () => void;
}) {
  const [path, setPath] = useState("");
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [offset, setOffset] = useState(0);
  const { rows, columns } = useTerminalSize();
  const lines = preview ? importSummary(preview) : [];
  // Fixed rows: Frame, actions, summary (wrapped separately), error.
  const summary = lines.slice(0, 2);
  const width = Math.max(1, (columns ?? 80) - 2);
  const details = lines.slice(2).flatMap((line, lineIndex) => {
    const wrapped: { key: string; text: string }[] = [];
    for (let i = 0; i < line.length; i += width) {
      wrapped.push({ key: `${lineIndex}:${i}`, text: line.slice(i, i + width) });
    }
    return wrapped;
  });
  const hint = "Existing entries stay unchanged. Source values are hidden.";
  const footer = preview ? "↑↓ scroll  y import  Esc cancel" : "Enter preview  Esc cancel";
  const summaryRows = summary.reduce((n, line) => n + Math.ceil(line.length / width), 0);
  const size =
    fitRows(
      rows,
      9 + summaryRows + Math.ceil(hint.length / width) + Math.ceil(footer.length / width),
    ) ?? 10;
  const start = Math.min(offset, Math.max(0, details.length - size));

  const submit = async () => {
    if (pending.current) return;
    if (!preview && !path.trim()) {
      setError("Path cannot be empty");
      return;
    }
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      if (preview) await onImport(preview);
      else {
        setPreview(await onPreview(path.trim()));
        setOffset(0);
      }
    } catch (err) {
      setPreview(null);
      setError(
        preview
          ? "Could not save import. Preview again before retrying."
          : `Could not read import. ${err instanceof ImportFormatError ? err.message : "Check the path."}`,
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  useInput((input, key) => {
    if (busy) return;
    if (key.escape || (preview && input === "n")) {
      onCancel();
      return;
    }
    if (!preview) return;
    if (key.downArrow) setOffset((n) => Math.min(Math.max(0, details.length - size), n + 1));
    else if (key.upArrow) setOffset((n) => Math.max(0, n - 1));
    else if ((key.return || input === "y") && preview.total > 0) void submit();
  });

  return (
    <Frame title={preview ? "Import preview" : "Import"} footer={footer}>
      {preview ? (
        <Box flexDirection="column" flexShrink={0}>
          {summary.map((line) => (
            <Text key={line} wrap="hard">
              {line}
            </Text>
          ))}
          <Text dimColor wrap="hard">
            {hint}
          </Text>
          <Box flexDirection="column" marginTop={1}>
            {details.slice(start, start + size).map((line) => (
              <Text key={line.key} wrap="truncate-end">
                {line.text}
              </Text>
            ))}
          </Box>
          {details.length ? (
            <Text dimColor>
              Details {start + 1}–{Math.min(start + size, details.length)} of {details.length}
            </Text>
          ) : null}
          <Box marginTop={1} gap={2}>
            {preview.total > 0 ? (
              <Action
                label="Import"
                onClick={() => {
                  void submit();
                }}
              />
            ) : (
              <Text>No usable entries.</Text>
            )}
            <Action
              label="Cancel"
              variant="ghost"
              onClick={() => {
                if (!pending.current) onCancel();
              }}
            />
          </Box>
        </Box>
      ) : (
        <>
          <Text dimColor>
            Import a Wardrune, Bitwarden, 1Password, KeePass or browser export, or generic CSV.
          </Text>
          <Field label="path" active={!busy}>
            <TextInput
              value={path}
              onChange={setPath}
              focus={!busy}
              onSubmit={() => {
                void submit();
              }}
            />
          </Field>
        </>
      )}
      {error ? <Text color={theme.danger}>✗ {error}</Text> : null}
      {busy ? <Busy label="Working…" /> : null}
    </Frame>
  );
}
