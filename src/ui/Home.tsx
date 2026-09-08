import { useState } from "react";
import { Box, Text, useInput, useApp } from "ink";
import type { EntryFields, VaultEntry } from "../types.js";
import { Frame } from "./Frame.js";
import { Clickable } from "./mouse.js";
import { AddEntry } from "./AddEntry.js";

type View =
  | { kind: "list" }
  | { kind: "detail"; id: string }
  | { kind: "edit"; id: string };

export function Home({
  entries,
  onAdd,
  onBackup,
  onUpdate,
}: {
  entries: VaultEntry[];
  onAdd: () => void;
  onBackup: () => void;
  onUpdate: (id: string, fields: EntryFields) => void | Promise<void>;
}) {
  const { exit } = useApp();
  const [selected, setSelected] = useState(0);
  const [view, setView] = useState<View>({ kind: "list" });

  const focused =
    view.kind === "list"
      ? null
      : (entries.find((entry) => entry.id === view.id) ?? null);
  const current = focused ? view : { kind: "list" as const };
  const safeIndex = entries.length === 0 ? 0 : Math.min(selected, entries.length - 1);

  useInput(
    (input, key) => {
      if (input === "q") {
        exit();
        return;
      }
      if (key.escape) {
        if (current.kind === "detail") {
          setView({ kind: "list" });
        }
        return;
      }
      if (current.kind === "detail" && focused) {
        if (input === "e") {
          setView({ kind: "edit", id: focused.id });
        }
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
        setView({ kind: "detail", id: entries[safeIndex].id });
      }
    },
    { isActive: current.kind !== "edit" },
  );

  if (current.kind === "edit" && focused) {
    const { name, username, password, url } = focused;
    return (
      <AddEntry
        title="Edit entry."
        initial={{ name, username, password, url }}
        onCancel={() => setView({ kind: "detail", id: focused.id })}
        onSave={async (fields) => {
          await onUpdate(focused.id, fields);
          setView({ kind: "list" });
        }}
      />
    );
  }

  if (focused) {
    return (
      <Frame footer="e/click edit  Esc back  q quit">
        <Text color="yellow">{focused.name}</Text>
        <Box flexDirection="column" marginTop={1}>
          <Box>
            <Box width={12}>
              <Text dimColor>username</Text>
            </Box>
            <Text>{focused.username || "—"}</Text>
          </Box>
          <Box>
            <Box width={12}>
              <Text dimColor>password</Text>
            </Box>
            <Text>{focused.password}</Text>
          </Box>
          <Box>
            <Box width={12}>
              <Text dimColor>url</Text>
            </Box>
            <Text>{focused.url || "—"}</Text>
          </Box>
        </Box>
        <Box marginTop={1}>
          <Clickable onClick={() => setView({ kind: "edit", id: focused.id })}>
            <Text color="yellow">[ Edit ]</Text>
          </Clickable>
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
                  setView({ kind: "detail", id: entry.id });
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
