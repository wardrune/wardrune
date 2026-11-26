import { useEffect, useState } from "react";
import { Box, Text, useApp, useInput } from "ink";
import type { VaultEntry } from "../types.js";
import { CLIPBOARD_CLEAR_DELAY_MS, copyToClipboard, secretFor } from "../clipboard.js";
import { detailFields } from "../secrets.js";
import { Action } from "./Action.js";
import { Frame } from "./Frame.js";
import { disableMouseTracking, enableMouseTracking } from "./mouse.js";
import { TYPE_LABEL, isPinned } from "./list.js";
import { theme } from "./theme.js";

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <Box>
      <Box width={12}>
        <Text dimColor>{label}</Text>
      </Box>
      <Text>{value}</Text>
    </Box>
  );
}

/**
 * One entry, secrets masked until reveal. Mount with `key={entry.id}` so
 * reveal/select/copy state resets when the entry changes.
 */
export function EntryDetail({
  entry,
  notice,
  onBack,
  onEdit,
  onDelete,
  onTogglePin,
  onLock,
}: {
  entry: VaultEntry;
  /** Error from a Home-level action (e.g. pin) to show under the actions. */
  notice?: string | null;
  onBack: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onTogglePin: () => void;
  onLock: () => void;
}) {
  const { exit } = useApp();
  const [revealed, setRevealed] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);

  // Select mode turns terminal mouse tracking off so the terminal's native
  // text selection works on a note body. Cleanup always restores tracking.
  const selecting = selectMode && entry.type === "note";
  useEffect(() => {
    if (!selecting) {
      return;
    }
    disableMouseTracking();
    return () => enableMouseTracking();
  }, [selecting]);

  const copySecret = async () => {
    const { label, value } = secretFor(entry);
    try {
      await copyToClipboard(value, {
        onCleared: () => {
          setCopyFailed(false);
          setCopyStatus("clipboard cleared");
        },
        onError: () => {
          setCopyFailed(true);
          setCopyStatus("could not clear clipboard");
        },
      });
      setCopyFailed(false);
      setCopyStatus(`copied ${label} · ${CLIPBOARD_CLEAR_DELAY_MS / 1000}s`);
    } catch {
      setCopyFailed(true);
      setCopyStatus("clipboard unavailable");
    }
  };

  useInput((input, key) => {
    if (input === "l") {
      onLock();
      return;
    }
    if (input === "q") {
      exit();
      return;
    }
    if (key.escape) {
      onBack();
      return;
    }
    if (input === "c") {
      void copySecret();
      return;
    }
    if (input === "r") {
      setRevealed((value) => !value);
      return;
    }
    if (input === "m" && entry.type === "note") {
      if (!selectMode) {
        setRevealed(true);
      }
      setSelectMode((value) => !value);
      return;
    }
    if (input === "e") {
      onEdit();
      return;
    }
    if (input === "p") {
      onTogglePin();
      return;
    }
    if (input === "d") {
      onDelete();
    }
  });

  const revealLabel = revealed ? "Hide" : "Reveal";
  const pinned = isPinned(entry);
  return (
    <Frame
      title={entry.name}
      footer={`c copy (${CLIPBOARD_CLEAR_DELAY_MS / 1000}s)  r ${revealLabel.toLowerCase()}${entry.type === "note" ? `  m ${selecting ? "mouse" : "select"}` : ""}  e edit  p ${pinned ? "unpin" : "pin"}  d delete  l lock  Esc back  q quit`}
    >
      <Text dimColor>
        {TYPE_LABEL[entry.type]}
        {pinned ? " · pinned" : ""}
      </Text>
      <Box flexDirection="column" marginTop={1}>
        {detailFields(entry, revealed).map((row) => (
          <DetailRow key={row.label} label={row.label} value={row.value} />
        ))}
      </Box>
      <Box marginTop={1} gap={2}>
        <Action
          label="Copy"
          onClick={() => {
            void copySecret();
          }}
        />
        <Action label={revealLabel} onClick={() => setRevealed((value) => !value)} />
        <Action label="Edit" onClick={onEdit} />
        <Action label={pinned ? "Unpin" : "Pin"} variant="ghost" onClick={onTogglePin} />
        <Action label="Delete" variant="danger" onClick={onDelete} />
        <Action label="Lock" variant="ghost" onClick={onLock} />
      </Box>
      {selecting ? (
        <Box marginTop={1}>
          <Text dimColor>
            Select mode: drag to highlight, click buttons disabled. m restores mouse.
          </Text>
        </Box>
      ) : null}
      {copyStatus ? (
        <Box marginTop={1}>
          {copyFailed ? (
            <Text color={theme.danger}>{copyStatus}</Text>
          ) : (
            <Text color={theme.success}>{copyStatus}</Text>
          )}
        </Box>
      ) : null}
      {notice ? (
        <Box marginTop={1}>
          <Text color={theme.danger}>{notice}</Text>
        </Box>
      ) : null}
    </Frame>
  );
}
