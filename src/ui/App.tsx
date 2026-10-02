import { useCallback, useEffect, useState } from "react";
import { Setup } from "./Setup.js";
import { Unlock } from "./Unlock.js";
import { Home } from "./Home.js";
import { AddEntry } from "./AddEntry.js";
import { Backup } from "./Backup.js";
import { Restore } from "./Restore.js";
import { ChangeMasterPassword } from "./ChangeMasterPassword.js";
import { enableMouseTracking, disableMouseTracking } from "./mouse.js";
import { useIdleLock } from "./useIdleLock.js";
import {
  addEntry,
  backupVault,
  changeMasterPassword,
  createVault,
  defaultBackupPath,
  deleteEntry,
  loadVault,
  restoreVault,
  saveVault,
  setEntryPinned,
  updateEntry,
  vaultExists,
} from "../vault.js";
import { lockSession } from "../session.js";
import type { VaultSession } from "../types.js";

type Screen = "setup" | "unlock" | "home" | "add" | "backup" | "restore" | "change-master";

export function App() {
  const [screen, setScreen] = useState<Screen>(vaultExists() ? "unlock" : "setup");
  const [session, setSession] = useState<VaultSession | null>(null);

  const lock = useCallback(() => {
    const next = lockSession();
    setScreen(next.screen);
    setSession(next.session);
  }, []);

  useIdleLock(session !== null, lock);

  useEffect(() => {
    enableMouseTracking();
    return () => {
      disableMouseTracking();
    };
  }, []);

  if (screen === "setup") {
    return (
      <Setup
        onCreated={async (password) => {
          const created = await createVault(password);
          setSession(created);
          setScreen("home");
        }}
        onRestore={() => setScreen("restore")}
      />
    );
  }

  if (screen === "unlock") {
    return (
      <Unlock
        onUnlock={async (password) => {
          const unlocked = await loadVault(password);
          setSession(unlocked);
          setScreen("home");
        }}
        onRestore={() => setScreen("restore")}
      />
    );
  }

  if (screen === "restore") {
    return (
      <Restore
        defaultPath={defaultBackupPath()}
        overwrite={vaultExists()}
        onCancel={() => {
          if (session) {
            setScreen("home");
            return;
          }
          setScreen(vaultExists() ? "unlock" : "setup");
        }}
        onRestore={async (srcPath, { force }) => {
          await restoreVault(srcPath, { force });
          setSession(null);
          setScreen("unlock");
        }}
      />
    );
  }

  if (!session) {
    return null;
  }

  if (screen === "add") {
    return (
      <AddEntry
        onCancel={() => setScreen("home")}
        onSave={async (fields) => {
          const next = addEntry(session, fields);
          await saveVault(next);
          setSession(next);
          setScreen("home");
        }}
      />
    );
  }

  if (screen === "backup") {
    return (
      <Backup
        defaultPath={defaultBackupPath()}
        onCancel={() => setScreen("home")}
        onSave={async (destPath) => {
          await backupVault(destPath);
          setScreen("home");
        }}
      />
    );
  }

  if (screen === "change-master") {
    return (
      <ChangeMasterPassword
        onCancel={() => setScreen("home")}
        onSave={async (currentPassword, newPassword) => {
          const next = await changeMasterPassword(session, currentPassword, newPassword);
          setSession(next);
          setScreen("home");
        }}
      />
    );
  }

  return (
    <Home
      entries={session.payload.entries}
      onAdd={() => setScreen("add")}
      onBackup={() => setScreen("backup")}
      onRestore={() => setScreen("restore")}
      onChangeMaster={() => setScreen("change-master")}
      onLock={lock}
      onUpdate={async (id, fields) => {
        const next = updateEntry(session, id, fields);
        await saveVault(next);
        setSession(next);
      }}
      onDelete={async (id) => {
        const next = deleteEntry(session, id);
        await saveVault(next);
        setSession(next);
      }}
      onTogglePin={async (id) => {
        const entry = session.payload.entries.find((item) => item.id === id);
        const next = setEntryPinned(session, id, entry?.pinned !== true);
        await saveVault(next);
        setSession(next);
      }}
    />
  );
}
