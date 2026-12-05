import { Box, Text } from "ink";
import type { VaultEntry } from "../types.js";
import { ConfirmAction } from "./ConfirmAction.js";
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
  return (
    <ConfirmAction
      title="Delete entry"
      label="Delete"
      pendingMessage="Writing vault…"
      failureMessage="Could not delete entry"
      onConfirm={onConfirm}
      onCancel={onCancel}
      onLock={onLock}
    >
      <Text color={theme.accent}>{entry.name}</Text>
      <Text dimColor>{TYPE_LABEL[entry.type]}</Text>
      <Box marginTop={1}>
        <Text>Delete this entry? This cannot be undone.</Text>
      </Box>
    </ConfirmAction>
  );
}
