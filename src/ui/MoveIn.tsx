import { Box, Text } from "ink";
import { useEffect, useState } from "react";
import type { VaultEntry } from "../types.js";
import { ActionMenu } from "./ActionMenu.js";
import { ConfirmAction } from "./ConfirmAction.js";
import { TYPE_LABEL } from "./list.js";
import { theme } from "./theme.js";

/** Pick a main-vault entry, confirm, then move it into the inner vault (one way). */
export function MoveIn({
  entries,
  onMove,
  onCancel,
  onLock,
}: {
  /** Movable main-vault entries; the caller only offers this screen when there are some. */
  entries: VaultEntry[];
  onMove: (id: string) => Promise<void>;
  onCancel: () => void;
  onLock: () => void;
}) {
  const [chosen, setChosen] = useState<VaultEntry | null>(null);
  const [closed, setClosed] = useState(false);

  // ActionMenu calls onClose before an item's run, so only cancel when nothing was chosen.
  useEffect(() => {
    if (closed && !chosen) onCancel();
  }, [closed, chosen, onCancel]);

  if (!chosen) {
    return (
      <ActionMenu
        title="Move entry in"
        items={entries.map((entry) => ({
          label: `${TYPE_LABEL[entry.type].padEnd(4)} ${entry.name}`,
          key: entry.id,
          run: () => setChosen(entry),
        }))}
        onClose={() => setClosed(true)}
        onLock={onLock}
      />
    );
  }

  return (
    <ConfirmAction
      title="Move entry"
      label="Move"
      pendingMessage="Writing vault…"
      failureMessage="Could not move entry"
      onConfirm={() => onMove(chosen.id)}
      onCancel={onCancel}
      onLock={onLock}
    >
      <Text color={theme.accent}>{chosen.name}</Text>
      <Text dimColor>{TYPE_LABEL[chosen.type]}</Text>
      <Box marginTop={1}>
        <Text>Move this entry here? It leaves the main list.</Text>
      </Box>
    </ConfirmAction>
  );
}
