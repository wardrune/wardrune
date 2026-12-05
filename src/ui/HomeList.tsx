import { Box, Text, useApp, useInput } from "ink";
import type { VaultEntry } from "../types.js";
import { Action } from "./Action.js";
import { Frame } from "./Frame.js";
import { Clickable } from "./mouse.js";
import { Field, TextInput } from "./TextInput.js";
import { theme } from "./theme.js";
import { useTerminalSize } from "./useTerminalSize.js";
import { TYPE_LABEL, isPinned, listStatus, visibleWindow, windowSize } from "./list.js";

export type ListFocus = "filter" | "rows";

/** Filterable, windowed entry list. Home owns filter/selection so they survive detail. */
export function HomeList({
  total,
  filtered,
  filter,
  onFilterChange,
  selected,
  onSelect,
  listFocus,
  onFocus,
  notice,
  onOpen,
  onTogglePin,
  onAdd,
  onBackup,
  onExport,
  onImport,
  onRestore,
  onChangeMaster,
  onLock,
}: {
  /** Unfiltered entry count. */
  total: number;
  filtered: VaultEntry[];
  filter: string;
  /** Accepts an updater so back-to-back keystrokes never read a stale filter. */
  onFilterChange: (value: string | ((previous: string) => string)) => void;
  /** Index into `filtered`, already clamped. */
  selected: number;
  onSelect: (index: number | ((index: number) => number)) => void;
  listFocus: ListFocus;
  onFocus: (focus: ListFocus) => void;
  notice?: string | null;
  onOpen: (entry: VaultEntry) => void;
  onTogglePin: (entry: VaultEntry) => void;
  onAdd: () => void;
  onBackup: () => void;
  onExport: () => void;
  onImport: () => void;
  onRestore: () => void;
  onChangeMaster: () => void;
  onLock: () => void;
}) {
  const { exit } = useApp();
  const { rows } = useTerminalSize();
  const size = windowSize(rows);
  const { start, end } = visibleWindow(filtered.length, selected, size);
  const visible = filtered.slice(start, end);
  const status = listStatus(selected, filtered.length, start, end);
  const filterActive = listFocus === "filter";
  const selectedEntry = filtered[selected];

  useInput((input, key) => {
    if (filterActive) {
      if (key.escape) {
        if (filter) {
          onFilterChange("");
        }
        onFocus("rows");
        return;
      }
      if (key.tab || key.downArrow || key.return) {
        onFocus("rows");
      }
      return;
    }
    if (key.escape) {
      if (filter) {
        onFilterChange("");
      }
      return;
    }
    if (input === "l") {
      onLock();
      return;
    }
    if (input === "q") {
      exit();
      return;
    }
    if (input === "/") {
      onFocus("filter");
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
    if (input === "i") {
      onImport();
      return;
    }
    if (input === "e") {
      onExport();
      return;
    }
    if (input === "r") {
      onRestore();
      return;
    }
    if (input === "m") {
      onChangeMaster();
      return;
    }
    if (input === "p") {
      if (selectedEntry) {
        onTogglePin(selectedEntry);
      }
      return;
    }
    if (key.upArrow) {
      if (selected === 0 && total > 0) {
        onFocus("filter");
        return;
      }
      onSelect((index) => Math.max(0, index - 1));
      return;
    }
    if (key.downArrow) {
      onSelect((index) => Math.min(Math.max(filtered.length - 1, 0), index + 1));
      return;
    }
    if (key.return && selectedEntry) {
      onOpen(selectedEntry);
      return;
    }
    if (
      input &&
      !key.ctrl &&
      !key.meta &&
      !key.upArrow &&
      !key.downArrow &&
      !key.leftArrow &&
      !key.rightArrow &&
      !key.tab &&
      !key.return &&
      !input.startsWith("[<")
    ) {
      onFocus("filter");
      onFilterChange((previous) => previous + input);
    }
  });

  const statusLine = total === 0 ? undefined : filter.trim() ? `${status} · filter` : status;

  return (
    <Frame
      title="Entries"
      status={statusLine}
      footer={
        filterActive
          ? "Type to filter  Tab/↓ list  Esc clear"
          : "↑↓ move  / filter (a/b/e/i/r/m/p/l/q too)  Enter open  p pin  a add  b backup  e export  i import  r restore  m master  l lock  q quit"
      }
    >
      {total === 0 ? (
        <Text dimColor>No entries yet. Press a or click Add.</Text>
      ) : (
        <Box flexDirection="column">
          <Field label="filter" active={filterActive}>
            <TextInput
              value={filter}
              onChange={onFilterChange}
              focus={filterActive}
              onSubmit={() => onFocus("rows")}
            />
          </Field>
          <Box flexDirection="column" marginTop={1}>
            {filtered.length === 0 ? (
              <Text dimColor>No matches.</Text>
            ) : (
              visible.map((entry, offset) => {
                const index = start + offset;
                const active = index === selected && listFocus === "rows";
                const pinned = isPinned(entry);
                return (
                  <Box key={entry.id}>
                    <Clickable
                      onClick={() => {
                        onSelect(index);
                        onFocus("rows");
                        onTogglePin(entry);
                      }}
                    >
                      <Text
                        color={active || pinned ? theme.accent : undefined}
                        inverse={active}
                        dimColor={!active && !pinned}
                      >
                        {pinned ? "* " : "  "}
                      </Text>
                    </Clickable>
                    <Clickable
                      onClick={() => {
                        onSelect(index);
                        onFocus("rows");
                        onOpen(entry);
                      }}
                    >
                      <Text color={active ? theme.accent : undefined} inverse={active}>
                        {active ? "› " : "  "}
                        <Text dimColor={!active}>{TYPE_LABEL[entry.type].padEnd(4)} </Text>
                        {entry.name}
                      </Text>
                    </Clickable>
                  </Box>
                );
              })
            )}
          </Box>
        </Box>
      )}
      <Box marginTop={1} gap={2}>
        <Action label="Add" onClick={onAdd} />
        {selectedEntry ? (
          <Action
            label={isPinned(selectedEntry) ? "Unpin" : "Pin"}
            variant="ghost"
            onClick={() => {
              onFocus("rows");
              onTogglePin(selectedEntry);
            }}
          />
        ) : null}
        <Action label="Backup" variant="ghost" onClick={onBackup} />
        <Action label="Import" variant="ghost" onClick={onImport} />
        <Action label="Export" variant="ghost" onClick={onExport} />
        <Action label="Restore" variant="ghost" onClick={onRestore} />
        <Action label="Master" variant="ghost" onClick={onChangeMaster} />
        <Action label="Lock" variant="ghost" onClick={onLock} />
      </Box>
      {notice ? (
        <Box marginTop={1}>
          <Text color={theme.danger}>{notice}</Text>
        </Box>
      ) : null}
    </Frame>
  );
}
