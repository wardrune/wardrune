import { useState } from "react";
import { Box, Text, useInput, useApp } from "ink";
import type { VaultEntry } from "../types.js";
import { Frame } from "./Frame.js";
import { Clickable } from "./mouse.js";

export function Home({
  entries,
  onAdd,
  onBackup,
}: {
  entries: VaultEntry[];
  onAdd: () => void;
  onBackup: () => void;
}) {
  const { exit } = useApp();
  const [selected, setSelected] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);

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
      return;
    }
    if (input === "a") {
      onAdd();
      return;
    }
    if (input === "b") {
      onBackup();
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
      <Frame footer="Esc back  q quit">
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
      </Frame>
    );
  }

  return (
    <Frame footer="↑↓ move  Enter/click open  a add  b backup  q quit">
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
      <Box marginTop={1} gap={2}>
        <Clickable onClick={onAdd}>
          <Text color="yellow">[ Add ]</Text>
        </Clickable>
        <Clickable onClick={onBackup}>
          <Text color="yellow">[ Backup ]</Text>
        </Clickable>
      </Box>
    </Frame>
  );
}
