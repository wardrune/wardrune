import { Box, Text } from "ink";
import { useEffect, useRef, useState } from "react";
import { type LeakReport, defaultTranscriptDirs, scanForLeaks } from "../leakScan.js";
import type { VaultEntry } from "../types.js";
import { Frame } from "./Frame.js";
import { Field, TextInput } from "./TextInput.js";
import { fitRows, listStatus, visibleWindow, wrappedLines } from "./list.js";
import { theme } from "./theme.js";
import { useInput } from "./useInput.js";
import { useTerminalSize } from "./useTerminalSize.js";

/** Finds vault secrets in agent transcripts and one workspace folder. Shows entry names and locations only. */
export function LeakScan({
  entries,
  defaultFolder,
  transcriptDirs = defaultTranscriptDirs(),
  onBack,
  onLock,
}: {
  entries: VaultEntry[];
  defaultFolder: string;
  transcriptDirs?: string[];
  onBack: () => void;
  onLock: () => void;
}) {
  const [folder, setFolder] = useState(defaultFolder);
  const [state, setState] = useState<"edit" | "scanning" | LeakReport>("edit");
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState(0);
  const { rows, columns } = useTerminalSize();
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);
  const report = typeof state === "object" ? state : null;
  const hits = report?.hits ?? [];
  const footer = report ? "↑↓ scroll  Enter scan again  Esc back  l lock" : "Enter scan  Esc back";
  const size = fitRows(rows, 8 + wrappedLines(footer, columns && columns - 2)) ?? hits.length;
  const { start, end } = visibleWindow(hits.length, selected, size);

  const scan = () => {
    setState("scanning");
    setError(null);
    const dirs = [...transcriptDirs, ...(folder.trim() ? [folder.trim()] : [])];
    running.current = new AbortController();
    scanForLeaks(entries, dirs, running.current.signal).then(
      (result) => {
        setSelected(0);
        setState(result);
      },
      () => {
        setError("Scan failed");
        setState("edit");
      },
    );
  };

  useInput((input, key) => {
    if (key.escape) onBack();
    else if (state === "scanning") return;
    else if (!report) return;
    else if (input === "l" && !key.ctrl && !key.meta) onLock();
    else if (key.return) setState("edit");
    else if (key.upArrow) setSelected((index) => Math.max(0, index - 1));
    else if (key.downArrow)
      setSelected((index) => Math.min(Math.max(hits.length - 1, 0), index + 1));
  });

  return (
    <Frame
      title="Leak scan"
      footer={footer}
      status={hits.length ? listStatus(selected, hits.length, start, end) : undefined}
    >
      <Text dimColor wrap="wrap">
        Looks for your passwords and keys in {transcriptDirs.join(", ")} and the folder below.
        Offline; values are never shown.
      </Text>
      {report ? (
        <Box flexDirection="column" marginTop={1}>
          <Text color={hits.length ? theme.danger : theme.success}>
            {hits.length ? `${hits.length} found` : "Nothing found"} in {report.files} files
            {report.skipped ? ` (${report.skipped} binary or unreadable skipped)` : ""}.
          </Text>
          {hits.slice(start, end).map((hit, offset) => (
            <Text key={`${hit.file}:${hit.line}:${hit.name}`} wrap="truncate-start">
              <Text color={theme.accent} inverse={start + offset === selected}>
                {hit.name}
              </Text>
              <Text dimColor>
                {"  "}
                {hit.file}:{hit.line}
              </Text>
            </Text>
          ))}
        </Box>
      ) : (
        <Box flexDirection="column" marginTop={1}>
          <Field label="folder" active>
            <TextInput
              value={folder}
              onChange={setFolder}
              focus={state === "edit"}
              onSubmit={scan}
            />
          </Field>
          {state === "scanning" ? <Text dimColor>Scanning…</Text> : null}
          {error ? <Text color={theme.danger}>{error}</Text> : null}
        </Box>
      )}
    </Frame>
  );
}
