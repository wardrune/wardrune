import { useState } from "react";
import { Box, Text, useInput, useApp } from "ink";
import type { EntryFields, EntryType, VaultEntry } from "../types.js";
import { secretFor, writeClipboard } from "../clipboard.js";
import { Frame } from "./Frame.js";
import { Clickable } from "./mouse.js";
import { AddEntry } from "./AddEntry.js";

type View =
  | { kind: "list" }
  | { kind: "detail"; id: string }
  | { kind: "edit"; id: string };

const TYPE_LABEL: Record<EntryType, string> = {
  password: "pass",
  apiKey: "api",
  note: "note",
};

function DetailRows({ entry }: { entry: VaultEntry }) {
  if (entry.type === "password") {
    return (
      <>
        <DetailRow label="username" value={entry.username || "—"} />
        <DetailRow label="password" value={entry.password} />
        <DetailRow label="url" value={entry.url || "—"} />
      </>
    );
  }
  if (entry.type === "apiKey") {
    return (
      <>
        <DetailRow label="key" value={entry.key} />
        <DetailRow label="url" value={entry.url || "—"} />
      </>
    );
  }
  return <DetailRow label="body" value={entry.body || "—"} />;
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
}: {
  entries: VaultEntry[];
  onAdd: () => void;
  onBackup: () => void;
  onUpdate: (id: string, fields: EntryFields) => void | Promise<void>;
}) {
  const { exit } = useApp();
  const [selected, setSelected] = useState(0);
  const [view, setView] = useState<View>({ kind: "list" });
  const [copyStatus, setCopyStatus] = useState<string | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);

  const focused =
    view.kind === "list"
      ? null
      : (entries.find((entry) => entry.id === view.id) ?? null);
  const current = focused ? view : { kind: "list" as const };
  const safeIndex = entries.length === 0 ? 0 : Math.min(selected, entries.length - 1);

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

  if (focused) {
    return (
      <Frame footer="c/click copy  e/click edit  Esc back  q quit">
        <Text color="yellow">{focused.name}</Text>
        <Text dimColor>{TYPE_LABEL[focused.type]}</Text>
        <Box flexDirection="column" marginTop={1}>
          <DetailRows entry={focused} />
        </Box>
        <Box marginTop={1} gap={2}>
          <Clickable
            onClick={() => {
              void copySecret(focused);
            }}
          >
            <Text color="yellow">[ Copy ]</Text>
          </Clickable>
          <Clickable onClick={() => setView({ kind: "edit", id: focused.id })}>
            <Text color="yellow">[ Edit ]</Text>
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
