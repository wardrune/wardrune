import { useState } from "react";
import { Box, Text, useInput, useApp } from "ink";
import type { VaultEntry } from "../types.js";
import { Frame } from "./Frame.js";
import { Clickable } from "./mouse.js";

export function Home({
  entries,
  onAdd,
  onEdit,
  initialOpenId = null,
}: {
  entries: VaultEntry[];
  onAdd: () => void;
  onEdit: (id: string) => void;
  initialOpenId?: string | null;
}) {
  const { exit } = useApp();
  const [selected, setSelected] = useState(0);
  const [openId, setOpenId] = useState<string | null>(initialOpenId);

  const openEntry = entries.find((entry) => entry.id === openId) ?? null;
  const safeIndex = entries.length === 0 ? 0 : Math.min(selected, entries.length - 1);

  useInput((input, key) => {
    if (input === "q") {
      exit();
      return;
    }
    if (key.escape) {
      if (openEntry) {
        setOpenId(null);
      }
      return;
    }
    if (openEntry) {
      if (input === "e") {
        onEdit(openEntry.id);
      }
      return;
    }
    if (input === "a") {
      onAdd();
      return;
    }
    if (key.upArrow) {
      setSelected((index) => Math.max(0, index - 1));
      return;
    }
    if (key.downArrow) {
      setSelected((index) => Math.min(Math.max(entries.length - 1, 0), index + 1));
      return;
    }
    if (key.return && entries[safeIndex]) {
      setOpenId(entries[safeIndex].id);
    }
  });

  if (openEntry) {
    return (
      <Frame footer="e/click edit  Esc back  q quit">
        <Text color="yellow">{openEntry.name}</Text>
        <Box flexDirection="column" marginTop={1}>
          <Box>
            <Box width={12}>
              <Text dimColor>username</Text>
            </Box>
            <Text>{openEntry.username || "—"}</Text>
          </Box>
          <Box>
            <Box width={12}>
              <Text dimColor>password</Text>
            </Box>
            <Text>{openEntry.password}</Text>
          </Box>
          <Box>
            <Box width={12}>
              <Text dimColor>url</Text>
            </Box>
            <Text>{openEntry.url || "—"}</Text>
          </Box>
        </Box>
        <Box marginTop={1}>
          <Clickable onClick={() => onEdit(openEntry.id)}>
            <Text color="yellow">[ Edit ]</Text>
          </Clickable>
        </Box>
      </Frame>
    );
  }

  return (
    <Frame footer="↑↓ move  Enter/click open  a add  q quit">
      {entries.length === 0 ? (
        <Text dimColor>No entries yet. Press a or click Add.</Text>
      ) : (
        <Box flexDirection="column">
          {entries.map((entry, index) => {
            const active = index === safeIndex;
            return (
              <Clickable
                key={entry.id}
                onClick={() => {
                  setSelected(index);
                  setOpenId(entry.id);
                }}
              >
                <Text color={active ? "yellow" : undefined} inverse={active}>
                  {active ? "› " : "  "}
                  {entry.name}
                </Text>
              </Clickable>
            );
          })}
        </Box>
      )}
      <Box marginTop={1}>
        <Clickable onClick={onAdd}>
          <Text color="yellow">[ Add ]</Text>
        </Clickable>
      </Box>
    </Frame>
  );
}
