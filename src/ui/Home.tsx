import { useEffect, useMemo, useRef, useState } from "react";
import { Box, Text, useInput, useApp, useStdout } from "ink";
import type { EntryFields, VaultEntry } from "../types.js";
import { CLIPBOARD_CLEAR_DELAY_MS, copyToClipboard, secretFor } from "../clipboard.js";
import { detailFields } from "../secrets.js";
import { Action } from "./Action.js";
import { Frame } from "./Frame.js";
import { Clickable, disableMouseTracking, enableMouseTracking } from "./mouse.js";
import { AddEntry } from "./AddEntry.js";
import { Field, TextInput } from "./TextInput.js";
import { theme } from "./theme.js";
import {
  TYPE_LABEL,
  isPinned,
  listedEntries,
  listStatus,
  visibleWindow,
  windowSize,
} from "./list.js";

type View =
  | { kind: "list" }
  | { kind: "detail"; id: string }
  | { kind: "edit"; id: string }
  | { kind: "confirm-delete"; id: string };

type ListFocus = "filter" | "rows";

function DetailRows({ entry, revealed }: { entry: VaultEntry; revealed: boolean }) {
  return (
    <>
      {detailFields(entry, revealed).map((row) => (
        <DetailRow key={row.label} label={row.label} value={row.value} />
      ))}
    </>
  );
}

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

function entryFields(entry: VaultEntry): EntryFields {
  if (entry.type === "password") {
    return {
      type: "password",
      name: entry.name,
      username: entry.username,
      password: entry.password,
      url: entry.url,
    };
  }
  if (entry.type === "apiKey") {
    return {
      type: "apiKey",
      name: entry.name,
      key: entry.key,
      url: entry.url,
    };
  }
  return {
    type: "note",
    name: entry.name,
    body: entry.body,
  };
}

export function Home({
  entries,
  onAdd,
  onBackup,
  onRestore,
  onChangeMaster,
  onLock,
  onUpdate,
  onDelete,
  onTogglePin,
}: {
  entries: VaultEntry[];
  onAdd: () => void;
  onBackup: () => void;
  onRestore: () => void;
  onChangeMaster: () => void;
  onLock: () => void;
  onUpdate: (id: string, fields: EntryFields) => void | Promise<void>;
  onDelete: (id: string) => void | Promise<void>;
  onTogglePin: (id: string) => void | Promise<void>;
}) {
  const { exit } = useApp();
  const { stdout } = useStdout();
  const [selected, setSelected] = useState(0);
  const [view, setView] = useState<View>({ kind: "list" });
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [filter, setFilter] = useState("");
  const [listFocus, setListFocus] = useState<ListFocus>("rows");
  const followId = useRef<string | null>(null);

  const focused =
    view.kind === "list" ? null : (entries.find((entry) => entry.id === view.id) ?? null);
  const current = focused ? view : { kind: "list" as const };

  const filtered = useMemo(() => listedEntries(entries, filter), [entries, filter]);
  const safeIndex = filtered.length === 0 ? 0 : Math.min(selected, filtered.length - 1);
  const size = windowSize(stdout?.rows);
  const { start, end } = visibleWindow(filtered.length, safeIndex, size);
  const visible = filtered.slice(start, end);
  const status = listStatus(safeIndex, filtered.length, start, end);

  // Reset reveal when leaving detail or switching entries.
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-run when view/entry changes
  useEffect(() => {
    setRevealed(false);
    setSelectMode(false);
  }, [current.kind, focused?.id]);

  // Select mode turns terminal mouse tracking off so the terminal's native
  // text selection works on a note body. Cleanup always restores tracking.
  const selecting = selectMode && current.kind === "detail" && focused?.type === "note";
  useEffect(() => {
    if (!selecting) {
      return;
    }
    disableMouseTracking();
    return () => enableMouseTracking();
  }, [selecting]);

  useEffect(() => {
    setSelected((index) => (filtered.length === 0 ? 0 : Math.min(index, filtered.length - 1)));
  }, [filtered.length]);

  useEffect(() => {
    const id = followId.current;
    if (!id) {
      return;
    }
    followId.current = null;
    const index = filtered.findIndex((entry) => entry.id === id);
    if (index >= 0) {
      setSelected(index);
    }
  }, [filtered]);

  const copySecret = async (entry: VaultEntry) => {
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

  const confirmDelete = async (id: string) => {
    if (deleteBusy) {
      return;
    }
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await onDelete(id);
      setView({ kind: "list" });
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : "Could not delete entry");
    } finally {
      setDeleteBusy(false);
    }
  };

  const togglePin = (entry: VaultEntry) => {
    followId.current = entry.id;
    void onTogglePin(entry.id);
  };

  const cancelDelete = () => {
    if (deleteBusy || !focused) {
      return;
    }
    setDeleteError(null);
    setView({ kind: "detail", id: focused.id });
  };

  useInput(
    (input, key) => {
      if (!focused || deleteBusy) {
        return;
      }
      if (input === "l") {
        onLock();
        return;
      }
      if (key.escape || input === "n") {
        cancelDelete();
        return;
      }
      if (key.return || input === "y") {
        void confirmDelete(focused.id);
      }
    },
    { isActive: current.kind === "confirm-delete" },
  );

  useInput(
    (input, key) => {
      if (input === "l" && listFocus !== "filter") {
        onLock();
        return;
      }
      if (input === "q" && listFocus !== "filter") {
        exit();
        return;
      }
      if (key.escape) {
        if (current.kind === "detail") {
          setCopyStatus(null);
          setCopyFailed(false);
          setView({ kind: "list" });
          return;
        }
        if (current.kind === "list") {
          if (filter) {
            setFilter("");
            setSelected(0);
            setListFocus("rows");
            return;
          }
          if (listFocus === "filter") {
            setListFocus("rows");
          }
        }
        return;
      }
      if (current.kind === "detail" && focused) {
        if (input === "c") {
          void copySecret(focused);
          return;
        }
        if (input === "r") {
          setRevealed((value) => !value);
          return;
        }
        if (input === "m" && focused.type === "note") {
          if (!selectMode) {
            setRevealed(true);
          }
          setSelectMode((value) => !value);
          return;
        }
        if (input === "e") {
          setView({ kind: "edit", id: focused.id });
          return;
        }
        if (input === "p") {
          togglePin(focused);
          return;
        }
        if (input === "d") {
          setDeleteError(null);
          setView({ kind: "confirm-delete", id: focused.id });
        }
        return;
      }
      if (current.kind !== "list") {
        return;
      }
      if (listFocus === "filter") {
        if (key.tab || key.downArrow || key.return) {
          setListFocus("rows");
        }
        return;
      }
      if (input === "/") {
        setListFocus("filter");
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
      if (input === "r") {
        onRestore();
        return;
      }
      if (input === "m") {
        onChangeMaster();
        return;
      }
      if (input === "p") {
        const entry = filtered[safeIndex];
        if (entry) {
          togglePin(entry);
        }
        return;
      }
      if (key.upArrow) {
        if (safeIndex === 0 && entries.length > 0) {
          setListFocus("filter");
          return;
        }
        setSelected((index) => Math.max(0, index - 1));
        return;
      }
      if (key.downArrow) {
        setSelected((index) => Math.min(Math.max(filtered.length - 1, 0), index + 1));
        return;
      }
      if (key.return && filtered[safeIndex]) {
        setView({ kind: "detail", id: filtered[safeIndex].id });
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
        setListFocus("filter");
        setFilter((value) => value + input);
        setSelected(0);
      }
    },
    { isActive: current.kind !== "edit" && current.kind !== "confirm-delete" },
  );

  if (current.kind === "edit" && focused) {
    return (
      <AddEntry
        title="Edit entry."
        initial={entryFields(focused)}
        onCancel={() => setView({ kind: "detail", id: focused.id })}
        onSave={async (fields) => {
          await onUpdate(focused.id, fields);
          setView({ kind: "list" });
        }}
      />
    );
  }

  if (current.kind === "confirm-delete" && focused) {
    return (
      <Frame title="Delete entry" footer="Enter/y delete  Esc/n cancel  l lock">
        <Text color={theme.accent}>{focused.name}</Text>
        <Text dimColor>{TYPE_LABEL[focused.type]}</Text>
        <Box marginTop={1}>
          <Text>Delete this entry? This cannot be undone.</Text>
        </Box>
        <Box marginTop={1} gap={2}>
          <Action
            label="Delete"
            variant="danger"
            onClick={() => {
              void confirmDelete(focused.id);
            }}
          />
          <Action label="Cancel" variant="ghost" onClick={cancelDelete} />
          <Action
            label="Lock"
            variant="ghost"
            onClick={() => {
              if (deleteBusy) {
                return;
              }
              onLock();
            }}
          />
        </Box>
        {deleteError ? (
          <Box marginTop={1}>
            <Text color={theme.danger}>{deleteError}</Text>
          </Box>
        ) : null}
        {deleteBusy ? (
          <Box marginTop={1}>
            <Text dimColor>Writing vault…</Text>
          </Box>
        ) : null}
      </Frame>
    );
  }

  if (focused) {
    const revealLabel = revealed ? "Hide" : "Reveal";
    return (
      <Frame
        title={focused.name}
        footer={`c copy (${CLIPBOARD_CLEAR_DELAY_MS / 1000}s)  r ${revealLabel.toLowerCase()}${focused.type === "note" ? `  m ${selecting ? "mouse" : "select"}` : ""}  e edit  p ${isPinned(focused) ? "unpin" : "pin"}  d delete  l lock  Esc back  q quit`}
      >
        <Text dimColor>
          {TYPE_LABEL[focused.type]}
          {isPinned(focused) ? " · pinned" : ""}
        </Text>
        <Box flexDirection="column" marginTop={1}>
          <DetailRows entry={focused} revealed={revealed} />
        </Box>
        <Box marginTop={1} gap={2}>
          <Action
            label="Copy"
            onClick={() => {
              void copySecret(focused);
            }}
          />
          <Action label={revealLabel} onClick={() => setRevealed((value) => !value)} />
          <Action label="Edit" onClick={() => setView({ kind: "edit", id: focused.id })} />
          <Action
            label={isPinned(focused) ? "Unpin" : "Pin"}
            variant="ghost"
            onClick={() => togglePin(focused)}
          />
          <Action
            label="Delete"
            variant="danger"
            onClick={() => {
              setDeleteError(null);
              setView({ kind: "confirm-delete", id: focused.id });
            }}
          />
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
      </Frame>
    );
  }

  const filterActive = listFocus === "filter";
  const selectedEntry = filtered[safeIndex];
  const statusLine =
    entries.length === 0 ? undefined : filter.trim() ? `${status} · filter` : status;

  return (
    <Frame
      title="Entries"
      status={statusLine}
      footer={
        filterActive
          ? "Type to filter  Tab/↓ list  Esc clear"
          : "↑↓ move  / filter (a/b/r/m/p/l/q too)  Enter open  p pin  a add  b backup  r restore  m master  l lock  q quit"
      }
    >
      {entries.length === 0 ? (
        <Text dimColor>No entries yet. Press a or click Add.</Text>
      ) : (
        <Box flexDirection="column">
          <Field label="filter" active={filterActive}>
            <TextInput
              value={filter}
              onChange={(value) => {
                setFilter(value);
                setSelected(0);
              }}
              focus={filterActive}
              onSubmit={() => setListFocus("rows")}
            />
          </Field>
          <Box flexDirection="column" marginTop={1}>
            {filtered.length === 0 ? (
              <Text dimColor>No matches.</Text>
            ) : (
              visible.map((entry, offset) => {
                const index = start + offset;
                const active = index === safeIndex && listFocus === "rows";
                const pinned = isPinned(entry);
                return (
                  <Box key={entry.id}>
                    <Clickable
                      onClick={() => {
                        setSelected(index);
                        setListFocus("rows");
                        togglePin(entry);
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
                        setSelected(index);
                        setListFocus("rows");
                        setView({ kind: "detail", id: entry.id });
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
              setListFocus("rows");
              togglePin(selectedEntry);
            }}
          />
        ) : null}
        <Action label="Backup" variant="ghost" onClick={onBackup} />
        <Action label="Restore" variant="ghost" onClick={onRestore} />
        <Action label="Master" variant="ghost" onClick={onChangeMaster} />
        <Action label="Lock" variant="ghost" onClick={onLock} />
      </Box>
    </Frame>
  );
}
