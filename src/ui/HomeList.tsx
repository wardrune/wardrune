import { Box, Text, useApp } from "ink";
import { useInput } from "./useInput.js";
import { type ReactNode, useRef, useState } from "react";
import { DEFAULT_SEQUENCE, advance, arrowsOf, keyName } from "../secretSequence.js";
import { siteLabel } from "../sites.js";
import type { EntryType, VaultEntry } from "../types.js";
import { Action } from "./Action.js";
import { unavailableHere } from "../platform.js";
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
  nextType,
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
  typeFilter,
  onTypeFilterChange,
  selected,
  onSelect,
  listFocus,
  onFocus,
  notice,
  warning,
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
  onLeakScan,
  onSendAll,
  onAgentActivity,
  onDeleted,
  onLock,
  onSecret,
  secretSequence = DEFAULT_SEQUENCE,
  menuItems,
}: {
  /** Unfiltered entry count. */
  total: number;
  filtered: VaultEntry[];
  filter: string;
  /** Accepts an updater so back-to-back keystrokes never read a stale filter. */
  onFilterChange: (value: string | ((previous: string) => string)) => void;
  /** Only this entry type is listed; null lists all. `t` steps through them. */
  typeFilter: EntryType | null;
  onTypeFilterChange: (type: EntryType | null) => void;
  /** Index into `filtered`, already clamped. */
  selected: number;
  onSelect: (index: number | ((index: number) => number)) => void;
  listFocus: ListFocus;
  onFocus: (focus: ListFocus) => void;
  notice?: string | null;
  /** Non-error line under the list, e.g. API keys about to expire (TIM-182). */
  warning?: string | null;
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
  onLeakScan: () => void;
  /** Main vault on macOS only. */
  onSendAll?: () => void;
  /** Agent Broker audit log; omit to hide the menu item. */
  onAgentActivity?: () => void;
  /** Saved versions of deleted entries; omit when there are none. */
  onDeleted?: () => void;
  onLock: () => void;
  onSecret?: () => void;
  /** Keys that call `onSecret`; see `src/secretSequence.ts`. */
  secretSequence?: readonly string[];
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
    ? "a–z filter  Tab/↓ list  Esc clear"
    : "↑↓ move  / filter  t type  Enter open  Tab Vault  a add  l lock  q quit";
  const cycleType = () => onTypeFilterChange(nextType(typeFilter));
  const size = Math.min(
    windowSize(rows),
    fitRows(
      rows,
      8 +
        wrappedLines(footer, columns && columns - 2) +
        (saved ? 1 : 0) +
        (notice ? 2 : 0) +
        (warning ? 2 : 0),
    ) ?? Infinity,
  );
  const { start, end } = visibleWindow(filtered.length, selected, size);
  const visible = filtered.slice(start, end);
  const status = listStatus(selected, filtered.length, start, end);
  const selectedEntry = filtered[selected];
  // ponytail: fixed breakpoint; make it configurable only if someone asks.
  const wide = (columns ?? 0) >= 100;

  const openMenu = () => {
    onFocus("vault");
    onDismissSaved?.();
    setMenuOpen(true);
  };

  useInput(
    (input, key) => {
      const { history, progress } = advance(sequence.current, keyName(input, key), secretSequence);
      sequence.current = history;
      if (progress === secretSequence.length) {
        onSecret?.();
        return;
      }
      if (progress > arrowsOf(secretSequence) && !filterActive) {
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
        if (typeFilter) {
          onTypeFilterChange(null);
        }
        return;
      }
      if (input === "t") {
        cycleType();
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
            { label: "Leak scan", run: onLeakScan },
            ...(onDeleted ? [{ label: "Restore deleted entry", run: onDeleted }] : []),
            ...(onAgentActivity
              ? [
                  {
                    label: "Agent activity",
                    run: onAgentActivity,
                    disabled: unavailableHere(["darwin", "linux"]),
                  },
                ]
              : []),
            ...(onSendAll
              ? [
                  {
                    label: "Send all to iPhone",
                    run: onSendAll,
                    disabled: unavailableHere(["darwin"]),
                  },
                ]
              : []),
          ]
        }
        onClose={() => setMenuOpen(false)}
        onLock={onLock}
      />
    );
  }

  const statusLine =
    total === 0
      ? undefined
      : [status, typeFilter ? TYPE_LABEL[typeFilter] : null, filter.trim() ? "filter" : null]
          .filter(Boolean)
          .join(" · ");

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
        <Box flexGrow={1} justifyContent="center" alignItems="center">
          <Text dimColor>
            No entries yet. Press{" "}
            <Text color={theme.accent} bold>
              a
            </Text>{" "}
            or click Add.
          </Text>
        </Box>
      ) : (
        <Box flexGrow={1}>
          <Box flexDirection="column" width={wide ? "45%" : "100%"} flexShrink={0}>
            <Box>
              <Box flexGrow={1}>
                <Field label="filter" active={filterActive}>
                  <TextInput
                    value={filter}
                    onChange={onFilterChange}
                    focus={filterActive}
                    onSubmit={() => onFocus("rows")}
                  />
                </Field>
              </Box>
              <Clickable onClick={cycleType}>
                <Text color={typeFilter ? theme.accent : undefined} dimColor={!typeFilter}>
                  type {typeFilter ? TYPE_LABEL[typeFilter] : "all"}
                </Text>
              </Clickable>
            </Box>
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
                        {pinned ? "★ " : "  "}
                      </Text>
                      <RatingDot entry={entry} />
                      <Clickable
                        onClick={() => {
                          onSelect(index);
                          onFocus("rows");
                          onOpen(entry);
                        }}
                      >
                        <Text
                          color={active ? theme.accent : undefined}
                          inverse={active}
                          wrap="truncate-end"
                        >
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
          {wide && selectedEntry ? <EntryPreview entry={selectedEntry} /> : null}
        </Box>
      )}
      {warning ? (
        <Box marginTop={1}>
          <Text color={theme.accent} wrap="truncate-end">
            ⚠ {warning}
          </Text>
        </Box>
      ) : null}
      {notice ? (
        <Box marginTop={1}>
          <Text color={theme.danger}>✗ {notice}</Text>
        </Box>
      ) : null}
    </Frame>
  );
}

function PreviewLine({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Box>
      <Box width={10} flexShrink={0}>
        <Text color={theme.label}>{label}</Text>
      </Box>
      <Text wrap="truncate-end">{children}</Text>
    </Box>
  );
}

const HIDDEN = "••••••••";

/** Right pane on wide terminals. Secrets stay masked; open the entry to reveal or copy. */
function EntryPreview({ entry }: { entry: VaultEntry }) {
  const attachments = entry.attachments?.length ?? 0;
  return (
    <Box
      flexGrow={1}
      flexDirection="column"
      marginLeft={2}
      paddingX={1}
      borderStyle="round"
      borderColor={theme.label}
      overflow="hidden"
    >
      <Text color={theme.accent} bold wrap="truncate-end">
        {entry.name}
      </Text>
      <Text dimColor wrap="truncate-end">
        {TYPE_LABEL[entry.type]}
        {entry.tags?.length ? `  ${entry.tags.map((tag) => `#${tag}`).join(" ")}` : ""}
      </Text>
      <Box flexDirection="column" marginTop={1}>
        {entry.type === "password" ? (
          <>
            {entry.username ? <PreviewLine label="user">{entry.username}</PreviewLine> : null}
            {entry.url ? <PreviewLine label="url">{entry.url}</PreviewLine> : null}
            <PreviewLine label="password">{HIDDEN}</PreviewLine>
            {entry.totp ? <PreviewLine label="2fa">on</PreviewLine> : null}
          </>
        ) : null}
        {entry.type === "apiKey" ? (
          <>
            {entry.url ? <PreviewLine label="url">{entry.url}</PreviewLine> : null}
            <PreviewLine label="key">{HIDDEN}</PreviewLine>
            {entry.expiresAt ? <PreviewLine label="expires">{entry.expiresAt}</PreviewLine> : null}
          </>
        ) : null}
        {entry.type === "note" ? <PreviewLine label="body">{HIDDEN}</PreviewLine> : null}
        {entry.type === "bookmark" ? (
          <>
            <PreviewLine label="site">{siteLabel(entry.site, entry.template)}</PreviewLine>
            {entry.links.map((link, index) => (
              <PreviewLine key={link + String(index)} label={index === 0 ? "links" : ""}>
                {link}
              </PreviewLine>
            ))}
          </>
        ) : null}
        {attachments ? <PreviewLine label="files">{attachments}</PreviewLine> : null}
      </Box>
      <Box marginTop={1}>
        <Text dimColor>
          <Text color={theme.accent} bold>
            Enter
          </Text>{" "}
          open
        </Text>
      </Box>
    </Box>
  );
}
