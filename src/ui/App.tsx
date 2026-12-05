import { useCallback, useEffect, useState } from "react";
import { Setup } from "./Setup.js";
import { Unlock } from "./Unlock.js";
import { Home } from "./Home.js";
import { AddEntry } from "./AddEntry.js";
import { Backup } from "./Backup.js";
import { Import } from "./Import.js";
import { Export } from "./Export.js";
import { Restore } from "./Restore.js";
import { ChangeMasterPassword } from "./ChangeMasterPassword.js";
import { enableMouseTracking, disableMouseTracking } from "./mouse.js";
import { useIdleLock } from "./useIdleLock.js";
import { useVaultController } from "./useVaultController.js";
import { defaultBackupPath, defaultExportPath, vaultExists } from "../vault.js";
import type { VaultController } from "../vaultController.js";

type Screen =
  | "setup"
  | "unlock"
  | "home"
  | "add"
  | "backup"
  | "export"
  | "import"
  | "restore"
  | "change-master";

/** Routes between screens; the controller owns the session and every vault write. */
export function App({ controller }: { controller?: VaultController }) {
  const [vault, session] = useVaultController(controller);
  const [screen, setScreen] = useState<Screen>(vaultExists() ? "unlock" : "setup");

  const lock = useCallback(() => {
    setScreen(vault.lock());
  }, [vault]);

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
          await vault.create(password);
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
          await vault.unlock(password);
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
          await vault.restore(srcPath, { force });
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
          await vault.add(fields);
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
          await vault.backup(destPath);
          setScreen("home");
        }}
      />
    );
  }

  if (screen === "import") {
    return (
      <Import
        onCancel={() => setScreen("home")}
        onPreview={(src) => vault.previewImport(src)}
        onImport={async (preview) => {
          await vault.importEntries(preview);
          if (vault.getSession()) setScreen("home");
        }}
      />
    );
  }

  if (screen === "export") {
    return (
      <Export
        defaultPath={defaultExportPath()}
        onCancel={() => setScreen("home")}
        onExport={async (destPath, masterPassword, { force }) => {
          await vault.exportEntries(masterPassword, destPath, { force });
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
          await vault.changeMaster(currentPassword, newPassword);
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
      onExport={() => setScreen("export")}
      onImport={() => setScreen("import")}
      onRestore={() => setScreen("restore")}
      onChangeMaster={() => setScreen("change-master")}
      onLock={lock}
      onUpdate={(id, fields) => vault.update(id, fields)}
      onDelete={(id) => vault.remove(id)}
      onTogglePin={(id) => vault.togglePin(id)}
    />
  );
}
