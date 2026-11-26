import { useState } from "react";
import { Box, Text, useInput } from "ink";
import type { VaultEntry } from "../types.js";
import { Action } from "./Action.js";
import { Frame } from "./Frame.js";
import { TYPE_LABEL } from "./list.js";
import { theme } from "./theme.js";

export function ConfirmDelete({
  entry,
  onConfirm,
  onCancel,
  onLock,
}: {
  entry: VaultEntry;
  onConfirm: () => Promise<void>;
  onCancel: () => void;
  onLock: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    if (busy) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete entry");
      setBusy(false);
    }
  };

  const cancel = () => {
    if (!busy) {
      onCancel();
    }
  };

  const lock = () => {
    if (!busy) {
      onLock();
    }
  };

  useInput((input, key) => {
    if (busy) {
      return;
    }
    if (input === "l") {
      onLock();
      return;
    }
    if (key.escape || input === "n") {
      onCancel();
      return;
    }
    if (key.return || input === "y") {
      void confirm();
    }
  });

  return (
    <Frame title="Delete entry" footer="Enter/y delete  Esc/n cancel  l lock">
      <Text color={theme.accent}>{entry.name}</Text>
      <Text dimColor>{TYPE_LABEL[entry.type]}</Text>
      <Box marginTop={1}>
        <Text>Delete this entry? This cannot be undone.</Text>
      </Box>
      <Box marginTop={1} gap={2}>
        <Action
          label="Delete"
          variant="danger"
          onClick={() => {
            void confirm();
          }}
        />
        <Action label="Cancel" variant="ghost" onClick={cancel} />
        <Action label="Lock" variant="ghost" onClick={lock} />
      </Box>
      {error ? (
        <Box marginTop={1}>
          <Text color={theme.danger}>{error}</Text>
        </Box>
      ) : null}
      {busy ? (
        <Box marginTop={1}>
          <Text dimColor>Writing vault…</Text>
        </Box>
      ) : null}
    </Frame>
  );
}
