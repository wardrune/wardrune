import { useEffect, useMemo, useRef, useState } from "react";
import { guessSite, linesToLinks } from "../sites.js";
import type { EntryFields, VaultEntry } from "../types.js";
import { AddEntry } from "./AddEntry.js";
import { ConfirmDelete } from "./ConfirmDelete.js";
import { EntryDetail } from "./EntryDetail.js";
import { HomeList, type ListFocus } from "./HomeList.js";
import { SendToIPhone } from "./SendToIPhone.js";
import { listedEntries } from "./list.js";

type View =
  | { kind: "list" }
  | { kind: "detail"; id: string }
  | { kind: "edit"; id: string }
  | { kind: "send"; id: string }
  | { kind: "convert"; id: string }
  | { kind: "confirm-delete"; id: string };

function entryFields(entry: VaultEntry): EntryFields {
  const tags = entry.tags?.length ? { tags: entry.tags } : {};
  if (entry.type === "password") {
    return {
      type: "password",
      name: entry.name,
      username: entry.username,
      password: entry.password,
      url: entry.url,
      ...tags,
    };
  }
  if (entry.type === "apiKey") {
    return {
      type: "apiKey",
      name: entry.name,
      key: entry.key,
      url: entry.url,
      ...tags,
    };
  }
  if (entry.type === "bookmark") {
    return {
      type: "bookmark",
      name: entry.name,
      site: entry.site,
      links: entry.links,
      ...tags,
    };
  }
  return {
    type: "note",
    name: entry.name,
    body: entry.body,
    ...tags,
  };
}

/** Prefill for turning a note's lines into a bookmark entry. */
function bookmarkFromNote(entry: Extract<VaultEntry, { type: "note" }>): EntryFields {
  return {
    type: "bookmark",
    name: entry.name,
    site: guessSite(entry.name),
    links: linesToLinks(entry.body),
    ...(entry.tags?.length ? { tags: entry.tags } : {}),
  };
}

/**
 * Entries home: routes between list, detail, edit (or note→bookmark convert),
 * and confirm-delete. Holds
 * the state that must survive those switches (filter, selection, focus).
 */
export function Home({
  entries,
  onAdd,
  onBackup,
  onExport,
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
  onExport: () => void;
  onRestore: () => void;
  onChangeMaster: () => void;
  onLock: () => void;
  onUpdate: (id: string, fields: EntryFields) => void | Promise<void>;
  onDelete: (id: string) => void | Promise<void>;
  onTogglePin: (id: string) => void | Promise<void>;
}) {
  const [selected, setSelected] = useState(0);
  const [view, setView] = useState<View>({ kind: "list" });
  const [filter, setFilter] = useState("");
  const [listFocus, setListFocus] = useState<ListFocus>("rows");
  const [notice, setNotice] = useState<string | null>(null);
  const followId = useRef<string | null>(null);

  const focused =
    view.kind === "list" ? null : (entries.find((entry) => entry.id === view.id) ?? null);

  const filtered = useMemo(() => listedEntries(entries, filter), [entries, filter]);
  const safeIndex = filtered.length === 0 ? 0 : Math.min(selected, filtered.length - 1);

  useEffect(() => {
    setSelected((index) => (filtered.length === 0 ? 0 : Math.min(index, filtered.length - 1)));
  }, [filtered.length]);

  // After a pin toggle re-sorts the list, keep the selection on that entry.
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

  const togglePin = (entry: VaultEntry) => {
    followId.current = entry.id;
    setNotice(null);
    Promise.resolve()
      .then(() => onTogglePin(entry.id))
      .catch((err: unknown) => {
        setNotice(err instanceof Error ? err.message : "Could not update pin");
      });
  };

  const show = (next: View) => {
    setNotice(null);
    setView(next);
  };

  if ((view.kind === "edit" || view.kind === "convert") && focused) {
    const converting = view.kind === "convert" && focused.type === "note";
    return (
      <AddEntry
        key={view.kind}
        title={converting ? "Convert to bookmarks." : "Edit entry."}
        initial={converting ? bookmarkFromNote(focused) : entryFields(focused)}
        onCancel={() => show({ kind: "detail", id: focused.id })}
        onSave={async (fields) => {
          await onUpdate(focused.id, fields);
          show({ kind: "list" });
        }}
      />
    );
  }

  if (view.kind === "confirm-delete" && focused) {
    return (
      <ConfirmDelete
        entry={focused}
        onConfirm={async () => {
          await onDelete(focused.id);
          show({ kind: "list" });
        }}
        onCancel={() => show({ kind: "detail", id: focused.id })}
        onLock={onLock}
      />
    );
  }

  if (view.kind === "send" && focused?.type === "password") {
    return (
      <SendToIPhone
        entry={focused}
        onBack={() => show({ kind: "detail", id: focused.id })}
        onLock={onLock}
      />
    );
  }

  if (focused) {
    return (
      <EntryDetail
        key={focused.id}
        entry={focused}
        notice={notice}
        onBack={() => show({ kind: "list" })}
        onEdit={() => show({ kind: "edit", id: focused.id })}
        onConvert={() => show({ kind: "convert", id: focused.id })}
        onDelete={() => show({ kind: "confirm-delete", id: focused.id })}
        onTogglePin={() => togglePin(focused)}
        onSend={
          process.platform === "darwin" && focused.type === "password"
            ? () => show({ kind: "send", id: focused.id })
            : undefined
        }
        onLock={onLock}
      />
    );
  }

  return (
    <HomeList
      total={entries.length}
      filtered={filtered}
      filter={filter}
      onFilterChange={(value) => {
        setFilter(value);
        setSelected(0);
      }}
      selected={safeIndex}
      onSelect={setSelected}
      listFocus={listFocus}
      onFocus={setListFocus}
      notice={notice}
      onOpen={(entry) => show({ kind: "detail", id: entry.id })}
      onTogglePin={togglePin}
      onAdd={onAdd}
      onBackup={onBackup}
      onExport={onExport}
      onRestore={onRestore}
      onChangeMaster={onChangeMaster}
      onLock={onLock}
    />
  );
}
