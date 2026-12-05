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
  | "home"
  | "add"
  | "backup"
  | "export"
  | "import"
  | "restore"
  | "locked-restore"
  | "change-master";

/** Routes between screens; the controller owns the session and every vault write. */
export function App({ controller }: { controller?: VaultController }) {
  const [vault, session] = useVaultController(controller);
  const [route, setRoute] = useState<{ screen: Screen }>({ screen: "home" });
  const { screen } = route;
  const show = (next: Screen) => setRoute({ screen: next });
  const returnHome = () => {
    // A completion from a screen we've left must not change the current route.
    setRoute((current) => (current === route ? { screen: "home" } : current));
  };

  const lock = useCallback(() => {
    vault.lock();
    setRoute({ screen: "home" });
  }, [vault]);

  useIdleLock(session !== null, lock);

  useEffect(() => {
    enableMouseTracking();
    return () => {
      disableMouseTracking();
    };
  }, []);

  if (screen === (session ? "restore" : "locked-restore")) {
    return (
      <Restore
        key={screen}
        defaultPath={defaultBackupPath()}
        overwrite={vaultExists()}
        onCancel={returnHome}
        onRestore={async (srcPath, { force }) => {
          await vault.restore(srcPath, { force });
          returnHome();
        }}
      />
    );
  }

  if (!session) {
    const onRestore = () => show("locked-restore");
    return vaultExists() ? (
      <Unlock
        onUnlock={async (password) => {
          await vault.unlock(password);
          returnHome();
        }}
        onRestore={onRestore}
      />
    ) : (
      <Setup
        onCreated={async (password) => {
          await vault.create(password);
          returnHome();
        }}
        onRestore={onRestore}
      />
    );
  }

  if (screen === "add") {
    return (
      <AddEntry
        onCancel={returnHome}
        onSave={async (fields) => {
          await vault.add(fields);
          returnHome();
        }}
      />
    );
  }

  if (screen === "backup") {
    return (
      <Backup
        defaultPath={defaultBackupPath()}
        onCancel={returnHome}
        onSave={async (destPath) => {
          await vault.backup(destPath);
          returnHome();
        }}
      />
    );
  }

  if (screen === "import") {
    return (
      <Import
        onCancel={returnHome}
        onPreview={(src) => vault.previewImport(src)}
        onImport={async (preview) => {
          await vault.importEntries(preview);
          returnHome();
        }}
      />
    );
  }

  if (screen === "export") {
    return (
      <Export
        defaultPath={defaultExportPath()}
        onCancel={returnHome}
        onExport={async (destPath, masterPassword, { force }) => {
          await vault.exportEntries(masterPassword, destPath, { force });
          returnHome();
        }}
      />
    );
  }

  if (screen === "change-master") {
    return (
      <ChangeMasterPassword
        onCancel={returnHome}
        onSave={async (currentPassword, newPassword) => {
          await vault.changeMaster(currentPassword, newPassword);
          returnHome();
        }}
      />
    );
  }

  return (
    <Home
      entries={session.payload.entries}
      onAdd={() => show("add")}
      onBackup={() => show("backup")}
      onExport={() => show("export")}
      onImport={() => show("import")}
      onRestore={() => show("restore")}
      onChangeMaster={() => show("change-master")}
      onLock={lock}
      onUpdate={(id, fields) => vault.update(id, fields)}
      onDelete={(id) => vault.remove(id)}
      onTogglePin={(id) => vault.togglePin(id)}
    />
  );
}
