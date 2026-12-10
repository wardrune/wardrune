import { useMemo, useState } from "react";
import { customTemplates, guessSite, linesToLinks } from "../sites.js";
import type { EntryFields, EntryType, EntryVersion, VaultEntry } from "../types.js";
import { ActionMenu } from "./ActionMenu.js";
import type { MenuItem } from "./ActionMenu.js";
import { AddEntry } from "./AddEntry.js";
import { ConfirmDelete } from "./ConfirmDelete.js";
import { EntryDetail } from "./EntryDetail.js";
import { expiryWarning } from "../health.js";
import { HealthCheck } from "./HealthCheck.js";
import { HomeList, type ListFocus } from "./HomeList.js";
import { LeakScan } from "./LeakScan.js";
import { SendToIPhone } from "./SendToIPhone.js";
import { listedEntries } from "./list.js";
import { sendableEntries } from "../qrTransfer.js";
import { unavailableHere } from "../platform.js";

type View =
  | { kind: "list" }
  | { kind: "health" }
  | { kind: "leaks" }
  | { kind: "detail"; id: string }
  | { kind: "edit"; id: string; from?: "health" }
  | { kind: "send"; id: string }
  | { kind: "send-all" }
  | { kind: "convert"; id: string }
  | { kind: "confirm-delete"; id: string }
  | { kind: "history"; id: string }
  | { kind: "deleted" };

/** `2026-12-01 14:03` (UTC). */
const when = (version: EntryVersion) => version.savedAt.slice(0, 16).replace("T", " ");

type Selection = { id: string; index: number };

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
  onImport,
  onRestore,
  onChangeMaster,
  onLock,
  onUpdate,
  onDelete,
  onTogglePin,
  attachments,
  saved,
  onDismissSaved,
  backupNotice,
  onSecret,
  secretSequence,
  onAgentActivity,
  menuItems,
  secret,
  history,
}: {
  entries: VaultEntry[];
  onAdd: () => void;
  onBackup: () => void;
  onExport: () => void;
  onImport: () => void;
  onRestore: () => void;
  onChangeMaster: () => void;
  onLock: () => void;
  onUpdate: (id: string, fields: EntryFields) => void | Promise<void>;
  onDelete: (id: string) => void | Promise<void>;
  onTogglePin: (id: string) => void | Promise<void>;
  /** Main vault only; omit to hide attachment actions. */
  attachments?: {
    attach: (id: string, path: string) => Promise<void>;
    save: (id: string, attachmentId: string, path: string) => Promise<string>;
    remove: (id: string, attachmentId: string) => Promise<void>;
  };
  saved?: boolean;
  onDismissSaved?: () => void;
  /** Auto-backup skipped or failed; shown on the list. */
  backupNotice?: string | null;
  onSecret?: () => void;
  secretSequence?: readonly string[];
  onAgentActivity?: () => void;
  menuItems?: MenuItem[];
  /** Showing the inner vault: Send to iPhone marks the payload for its secret list. */
  secret?: boolean;
  /** Main vault only (TIM-176): saved versions, newest first, and how to bring one back. */
  history?: {
    versions: EntryVersion[];
    deleted: EntryVersion[];
    restore: (version: EntryVersion) => Promise<void>;
  };
}) {
  const [selection, setSelection] = useState<Selection | null>(null);
  const [view, setView] = useState<View>({ kind: "list" });
  const [filter, setFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState<EntryType | null>(null);
  const [listFocus, setListFocus] = useState<ListFocus>("rows");
  const [notice, setNotice] = useState<string | null>(null);

  const focused =
    view.kind === "list" ||
    view.kind === "health" ||
    view.kind === "leaks" ||
    view.kind === "send-all" ||
    view.kind === "deleted"
      ? null
      : (entries.find((entry) => entry.id === view.id) ?? null);

  const filtered = useMemo(
    () => listedEntries(entries, filter, typeFilter),
    [entries, filter, typeFilter],
  );
  // Stable between renders: SendToIPhone restarts its transfer when `entry` changes.
  // Not memoized: the day count changes with the clock, not just with entries.
  const expiring = expiryWarning(entries);
  const sendable = useMemo(() => sendableEntries(entries), [entries]);
  const indexOf = (current: Selection | null) => {
    if (!current) {
      return 0;
    }
    const index = filtered.findIndex((entry) => entry.id === current.id);
    return index >= 0 ? index : Math.max(0, Math.min(current.index, filtered.length - 1));
  };
  const selected = indexOf(selection);

  const select = (next: number | ((index: number) => number)) => {
    setSelection((current) => {
      const index = typeof next === "function" ? next(indexOf(current)) : next;
      const entry = filtered[index];
      return entry ? { id: entry.id, index } : null;
    });
  };

  const togglePin = async (entry: VaultEntry) => {
    select(filtered.indexOf(entry));
    setNotice(null);
    try {
      await onTogglePin(entry.id);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Could not update pin");
    }
  };

  const show = (next: View) => {
    setNotice(null);
    setView(next);
  };

  const restore = async (version: EntryVersion) => {
    try {
      await history?.restore(version);
      show({ kind: "detail", id: version.entry.id });
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Could not restore");
    }
  };

  const pick = (title: string, versions: EntryVersion[], label: (v: EntryVersion) => string) => (
    <ActionMenu
      title={title}
      items={versions.map((version) => ({
        key: `${version.entry.id} ${version.savedAt}`,
        label: label(version),
        run: () => void restore(version),
      }))}
      onClose={() =>
        setView(view.kind === "history" ? { kind: "detail", id: view.id } : { kind: "list" })
      }
      onLock={onLock}
    />
  );

  if (view.kind === "history" && focused && history) {
    return pick(
      "Restore version",
      history.versions.filter((v) => v.entry.id === focused.id),
      (v) => `${when(v)} before ${v.reason}`,
    );
  }

  if (view.kind === "deleted" && history) {
    return pick("Restore deleted", history.deleted, (v) => `${when(v)} ${v.entry.name}`);
  }

  if ((view.kind === "edit" || view.kind === "convert") && focused) {
    const converting = view.kind === "convert" && focused.type === "note";
    return (
      <AddEntry
        key={view.kind}
        title={converting ? "Convert to bookmarks." : "Edit entry."}
        initial={converting ? bookmarkFromNote(focused) : focused}
        templates={customTemplates(entries)}
        onCancel={() =>
          show(
            view.kind === "edit" && view.from
              ? { kind: view.from }
              : { kind: "detail", id: focused.id },
          )
        }
        onSave={async (fields) => {
          await onUpdate(focused.id, fields);
          show(view.kind === "edit" && view.from ? { kind: view.from } : { kind: "list" });
        }}
      />
    );
  }

  if (view.kind === "health") {
    return (
      <HealthCheck
        entries={entries}
        onEdit={(id) => show({ kind: "edit", id, from: "health" })}
        onBack={() => show({ kind: "list" })}
        onLock={onLock}
      />
    );
  }

  if (view.kind === "leaks") {
    return (
      <LeakScan
        entries={[...entries, ...(history?.versions.map((version) => version.entry) ?? [])]}
        defaultFolder={process.cwd()}
        onBack={() => show({ kind: "list" })}
        onLock={onLock}
      />
    );
  }

  if (view.kind === "confirm-delete" && focused) {
    return (
      <ConfirmDelete
        entry={focused}
        onConfirm={async () => {
          await onDelete(focused.id);
          const neighbor = filtered[selected + 1] ?? filtered[selected - 1];
          setSelection(neighbor ? { id: neighbor.id, index: selected } : null);
          show({ kind: "list" });
        }}
        onCancel={() => show({ kind: "detail", id: focused.id })}
        onLock={onLock}
      />
    );
  }

  if (view.kind === "send-all") {
    return <SendToIPhone entry={sendable} onBack={() => show({ kind: "list" })} onLock={onLock} />;
  }

  if (view.kind === "send" && (focused?.type === "password" || focused?.type === "bookmark")) {
    return (
      <SendToIPhone
        entry={focused}
        secret={secret}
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
        secret={secret}
        notice={notice}
        onBack={() => show({ kind: "list" })}
        onEdit={() => show({ kind: "edit", id: focused.id })}
        onConvert={() => show({ kind: "convert", id: focused.id })}
        onDelete={() => show({ kind: "confirm-delete", id: focused.id })}
        onHistory={
          history?.versions.some((v) => v.entry.id === focused.id)
            ? () => show({ kind: "history", id: focused.id })
            : undefined
        }
        onTogglePin={() => togglePin(focused)}
        onSend={
          process.platform === "darwin" &&
          (focused.type === "password" || focused.type === "bookmark")
            ? () => show({ kind: "send", id: focused.id })
            : undefined
        }
        sendDisabled={
          focused.type === "password" || focused.type === "bookmark"
            ? unavailableHere(["darwin"])
            : undefined
        }
        onLock={onLock}
        onAttach={attachments && ((path) => attachments.attach(focused.id, path))}
        onSaveAttachment={attachments && ((aid, path) => attachments.save(focused.id, aid, path))}
        onRemoveAttachment={attachments && ((aid) => attachments.remove(focused.id, aid))}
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
        setSelection(null);
      }}
      typeFilter={typeFilter}
      onTypeFilterChange={(type) => {
        setTypeFilter(type);
        setSelection(null);
      }}
      selected={selected}
      onSelect={select}
      listFocus={listFocus}
      onFocus={setListFocus}
      notice={notice ?? backupNotice}
      warning={expiring}
      onOpen={(entry) => {
        onDismissSaved?.();
        show({ kind: "detail", id: entry.id });
      }}
      saved={saved}
      onDismissSaved={onDismissSaved}
      onAdd={onAdd}
      onBackup={onBackup}
      onExport={onExport}
      onImport={onImport}
      onRestore={onRestore}
      onChangeMaster={onChangeMaster}
      onHealth={() => show({ kind: "health" })}
      onLeakScan={() => show({ kind: "leaks" })}
      onSendAll={secret ? undefined : () => show({ kind: "send-all" })}
      onLock={onLock}
      onSecret={onSecret}
      secretSequence={secretSequence}
      onAgentActivity={onAgentActivity}
      onDeleted={history?.deleted.length ? () => show({ kind: "deleted" }) : undefined}
      menuItems={menuItems}
    />
  );
}
