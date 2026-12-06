import { Box, Text, useApp, useInput } from "ink";
import { useRef, useState } from "react";
import { ARROWS, SEQUENCE_LENGTH, advance, keyName } from "../secretSequence.js";
import type { VaultEntry } from "../types.js";
import { Action } from "./Action.js";
import { ActionMenu, type MenuItem } from "./ActionMenu.js";
import { Frame } from "./Frame.js";
import { RatingDot } from "./HealthCheck.js";
import { Clickable } from "./mouse.js";
import { Field, TextInput } from "./TextInput.js";
import { theme } from "./theme.js";
import { useTerminalSize } from "./useTerminalSize.js";
import {
  TYPE_LABEL,
  fitRows,
  isPinned,
  listStatus,
  visibleWindow,
  windowSize,
  wrappedLines,
} from "./list.js";

export type ListFocus = "filter" | "rows" | "vault";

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
  saved,
  onDismissSaved,
  onAdd,
  onBackup,
  onExport,
  onImport,
  onRestore,
  onChangeMaster,
  onHealth,
  onLock,
  onSecret,
  menuItems,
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
  saved?: boolean;
  onDismissSaved?: () => void;
  onAdd: () => void;
  onBackup: () => void;
  onExport: () => void;
  onImport: () => void;
  onRestore: () => void;
  onChangeMaster: () => void;
  onHealth: () => void;
  onLock: () => void;
  onSecret?: () => void;
  /** Replaces the Vault menu's items. */
  menuItems?: MenuItem[];
}) {
  const { exit } = useApp();
  const [menuOpen, setMenuOpen] = useState(false);
  const sequence = useRef<string[]>([]);
  const { rows, columns } = useTerminalSize();
  const filterActive = listFocus === "filter";
  const vaultFocused = listFocus === "vault";
  const footer = filterActive
    ? "Type to filter  Tab/↓ list  Esc clear"
    : "↑↓ move  / filter  Enter open  Tab Vault  a add  l lock  q quit";
  const size = Math.min(
    windowSize(rows),
    fitRows(
      rows,
      10 + wrappedLines(footer, columns && columns - 2) + (saved ? 1 : 0) + (notice ? 2 : 0),
    ) ?? Infinity,
  );
  const { start, end } = visibleWindow(filtered.length, selected, size);
  const visible = filtered.slice(start, end);
  const status = listStatus(selected, filtered.length, start, end);
  const selectedEntry = filtered[selected];

  const openMenu = () => {
    onFocus("vault");
    onDismissSaved?.();
    setMenuOpen(true);
  };

  useInput(
    (input, key) => {
      const { history, progress } = advance(sequence.current, keyName(input, key));
      sequence.current = history;
      if (progress === SEQUENCE_LENGTH) {
        onSecret?.();
        return;
      }
      if (progress > ARROWS && !filterActive) {
        return;
      }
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
      if (key.tab) {
        onFocus(vaultFocused ? "rows" : "vault");
        return;
      }
      if (vaultFocused && (key.return || input === "\r" || input === "\n")) {
        openMenu();
        return;
      }
      if (vaultFocused && (key.upArrow || key.downArrow)) {
        onFocus("rows");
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
    },
    { isActive: !menuOpen },
  );

  if (menuOpen) {
    return (
      <ActionMenu
        title="Vault"
        items={
          menuItems ?? [
            { label: "Create encrypted backup", run: onBackup },
            { label: "Restore encrypted backup", run: onRestore },
            { label: "Import entries", run: onImport },
            { label: "Export plaintext", run: onExport },
            { label: "Change master password", run: onChangeMaster },
            { label: "Health check", run: onHealth },
          ]
        }
        onClose={() => setMenuOpen(false)}
        onLock={onLock}
      />
    );
  }

  const statusLine = total === 0 ? undefined : filter.trim() ? `${status} · filter` : status;

  return (
    <Frame
      title="Entries"
      status={statusLine}
      footer={footer}
      popup={saved ? "Entry saved" : undefined}
    >
      <Box marginBottom={1} gap={2}>
        <Action label="Add" onClick={onAdd} />
        <Action label="Vault" variant="ghost" focused={vaultFocused} onClick={openMenu} />
        <Action label="Lock" variant="ghost" onClick={onLock} />
      </Box>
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
                    <Text
                      color={active || pinned ? theme.accent : undefined}
                      inverse={active}
                      dimColor={!active && !pinned}
                    >
                      {pinned ? "* " : "  "}
                    </Text>
                    <RatingDot entry={entry} />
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
      {notice ? (
        <Box marginTop={1}>
          <Text color={theme.danger}>{notice}</Text>
        </Box>
      ) : null}
    </Frame>
  );
}
