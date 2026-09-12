import { useEffect, useState } from "react";
import { Box, Text, useInput, useApp } from "ink";
import type { EntryFields, EntryType, VaultEntry } from "../types.js";
import { secretFor, writeClipboard } from "../clipboard.js";
import { detailFields } from "../secrets.js";
import { Frame } from "./Frame.js";
import { Clickable } from "./mouse.js";
import { AddEntry } from "./AddEntry.js";

type View =
  | { kind: "list" }
  | { kind: "detail"; id: string }
  | { kind: "edit"; id: string }
  | { kind: "confirm-delete"; id: string };

const TYPE_LABEL: Record<EntryType, string> = {
  password: "pass",
  apiKey: "api",
  note: "note",
};

function DetailRows({
  entry,
  revealed,
}: {
  entry: VaultEntry;
  revealed: boolean;
}) {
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
  onUpdate,
  onDelete,
}: {
  entries: VaultEntry[];
  onAdd: () => void;
  onBackup: () => void;
  onUpdate: (id: string, fields: EntryFields) => void | Promise<void>;
  onDelete: (id: string) => void | Promise<void>;
}) {
  const { exit } = useApp();
  const [selected, setSelected] = useState(0);
  const [view, setView] = useState<View>({ kind: "list" });
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(false);

  const focused =
    view.kind === "list"
      ? null
      : (entries.find((entry) => entry.id === view.id) ?? null);
  const current = focused ? view : { kind: "list" as const };
  const safeIndex = entries.length === 0 ? 0 : Math.min(selected, entries.length - 1);

  useEffect(() => {
    setRevealed(false);
  }, [current.kind, focused?.id]);

  const copySecret = async (entry: VaultEntry) => {
    const { label, value } = secretFor(entry);
    try {
      await writeClipboard(value);
      setCopyFailed(false);
      setCopyStatus(`copied ${label}`);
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
      if (input === "q") {
        exit();
        return;
      }
      if (key.escape) {
        if (current.kind === "detail") {
          setCopyStatus(null);
          setCopyFailed(false);
          setView({ kind: "list" });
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
        if (input === "e") {
          setView({ kind: "edit", id: focused.id });
          return;
        }
        if (input === "d") {
          setDeleteError(null);
          setView({ kind: "confirm-delete", id: focused.id });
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
      <Frame footer="Enter/y delete  Esc/n cancel">
        <Text color="yellow">{focused.name}</Text>
        <Text dimColor>{TYPE_LABEL[focused.type]}</Text>
        <Box marginTop={1}>
          <Text>Delete this entry? This cannot be undone.</Text>
        </Box>
        <Box marginTop={1} gap={2}>
          <Clickable
            onClick={() => {
              void confirmDelete(focused.id);
            }}
          >
            <Text color="yellow">[ Delete ]</Text>
          </Clickable>
          <Clickable onClick={cancelDelete}>
            <Text color="yellow">[ Cancel ]</Text>
          </Clickable>
        </Box>
        {deleteError ? (
          <Box marginTop={1}>
            <Text color="red">{deleteError}</Text>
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
    const revealHint = revealed ? "r/click hide" : "r/click reveal";
    return (
      <Frame footer={`c/click copy  ${revealHint}  e/click edit  d/click delete  Esc back  q quit`}>
        <Text color="yellow">{focused.name}</Text>
        <Text dimColor>{TYPE_LABEL[focused.type]}</Text>
        <Box flexDirection="column" marginTop={1}>
          <DetailRows entry={focused} revealed={revealed} />
        </Box>
        <Box marginTop={1} gap={2}>
          <Clickable
            onClick={() => {
              void copySecret(focused);
            }}
          >
            <Text color="yellow">[ Copy ]</Text>
          </Clickable>
          <Clickable onClick={() => setRevealed((value) => !value)}>
            <Text color="yellow">{revealed ? "[ Hide ]" : "[ Reveal ]"}</Text>
          </Clickable>
          <Clickable onClick={() => setView({ kind: "edit", id: focused.id })}>
            <Text color="yellow">[ Edit ]</Text>
          </Clickable>
          <Clickable
            onClick={() => {
              setDeleteError(null);
              setView({ kind: "confirm-delete", id: focused.id });
            }}
          >
            <Text color="yellow">[ Delete ]</Text>
          </Clickable>
        </Box>
        {copyStatus ? (
          <Box marginTop={1}>
            {copyFailed ? (
              <Text color="red">{copyStatus}</Text>
            ) : (
              <Text dimColor>{copyStatus}</Text>
            )}
          </Box>
        ) : null}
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
                  <Text dimColor={!active}>{TYPE_LABEL[entry.type].padEnd(4)} </Text>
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
