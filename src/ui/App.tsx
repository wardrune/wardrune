import { Box } from "ink";
import { InputPaused } from "./useInput.js";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Setup } from "./Setup.js";
import { Unlock } from "./Unlock.js";
import { Home } from "./Home.js";
import { AddEntry } from "./AddEntry.js";
import { Backup } from "./Backup.js";
import { Import } from "./Import.js";
import { Export } from "./Export.js";
import { Restore } from "./Restore.js";
import { ChangeMasterPassword } from "./ChangeMasterPassword.js";
import { MoveIn } from "./MoveIn.js";
import { SecretGate } from "./SecretGate.js";
import { FillPrompt } from "./FillPrompt.js";
import { AgentActivity } from "./AgentActivity.js";
import { AgentPrompt } from "./AgentPrompt.js";
import { SequenceSetup } from "./SequenceSetup.js";
import { applyTheme } from "./theme.js";
import { enableMouseTracking, disableMouseTracking } from "./mouse.js";
import { useIdleLock } from "./useIdleLock.js";
import { useVaultController } from "./useVaultController.js";
import { customTemplates } from "../sites.js";
import {
  defaultBackupPath,
  defaultExportPath,
  deletedVersions,
  vaultExists,
  vaultFactors,
} from "../vault.js";
import type { VaultController } from "../vaultController.js";

type Screen =
  | "home"
  | "add"
  | "backup"
  | "export"
  | "import"
  | "restore"
  | "locked-restore"
  | "change-master"
  | "secret-gate"
  | "sequence"
  | "move-in"
  | "agent-activity";

type Session = NonNullable<ReturnType<typeof useVaultController>[1]>;

/** Routes between screens; the controller owns the session and every vault write. */
export function App({ controller }: { controller?: VaultController }) {
  const [vault, session, secret] = useVaultController(controller);
  applyTheme(secret != null && !secret.plainLook);
  const fillPrompt = useSyncExternalStore(vault.fill.subscribe, vault.fill.getPending);
  const agentPrompt = useSyncExternalStore(vault.agentGate.subscribe, vault.agentGate.getPending);
  const [route, setRoute] = useState<{ screen: Screen; saved?: boolean; offer?: boolean }>({
    screen: "home",
  });
  const { screen } = route;
  const show = (next: Screen) => setRoute({ screen: next });
  const returnHome = (saved = false) => {
    // A completion from a screen we've left must not change the current route.
    setRoute((current) => (current === route ? { screen: "home", saved } : current));
  };
  const cancel = () => returnHome();

  useEffect(() => {
    if (!route.saved) return;
    const timer = setTimeout(() => {
      setRoute((current) => (current === route ? { screen: "home" } : current));
    }, 2_000);
    return () => clearTimeout(timer);
  }, [route]);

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
        onCancel={cancel}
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
        factors={vaultFactors()}
        onUnlock={async (password, keyfile) => {
          await vault.unlock(password, { keyfile: keyfile.trim() || undefined });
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

  // A prompt covers the open screen, which stays mounted (input paused) so a half-typed form survives.
  const prompt = fillPrompt ? (
    <FillPrompt key={fillPrompt.origin} prompt={fillPrompt} onLock={lock} />
  ) : agentPrompt ? (
    <AgentPrompt key={agentPrompt.id} prompt={agentPrompt} onLock={lock} />
  ) : null;
  return (
    <>
      {prompt}
      <InputPaused.Provider value={prompt !== null}>
        <Box display={prompt ? "none" : "flex"} flexDirection="column">
          {renderScreen(session)}
        </Box>
      </InputPaused.Provider>
    </>
  );

  function renderScreen(session: Session) {
    if (screen === "agent-activity" && !secret) {
      return <AgentActivity log={vault.agentLog()} onBack={cancel} onLock={lock} />;
    }

    if (screen === "add") {
      return (
        <AddEntry
          templates={customTemplates((secret ?? session.payload).entries)}
          onCancel={cancel}
          onSave={async (fields) => {
            await (secret ? vault.secretAdd(fields) : vault.add(fields));
            returnHome(true);
          }}
        />
      );
    }

    if (screen === "backup") {
      return (
        <Backup
          defaultPath={defaultBackupPath()}
          onCancel={cancel}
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
          onCancel={cancel}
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
          onCancel={cancel}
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
          factors={session.factor?.names}
          onCancel={cancel}
          onCurrentSubmit={(value) => {
            void vault.tryOpenSecret(value).then((opened) => {
              if (opened) returnHome();
            });
          }}
          onSave={async (currentPassword, newPassword, factors) => {
            await vault.changeMaster(currentPassword, newPassword, factors);
            returnHome();
          }}
        />
      );
    }

    if (screen === "secret-gate") {
      return (
        <SecretGate
          create={!vault.hasSecret()}
          onCancel={cancel}
          onOpen={async (passphrase) => {
            await vault.openSecret(passphrase);
            // Offer a private sequence until one is recorded or the offer is skipped.
            setRoute((current) =>
              current !== route
                ? current
                : vault.usesDefaultSequence()
                  ? { screen: "sequence", offer: true }
                  : { screen: "home" },
            );
          }}
        />
      );
    }

    const movable = session.payload.entries.filter((entry) => entry.type !== "apiKey");

    if (screen === "move-in" && secret && movable.length > 0) {
      return (
        <MoveIn
          entries={movable}
          onCancel={cancel}
          onLock={lock}
          onMove={async (id) => {
            await vault.moveToSecret(id);
            returnHome(true);
          }}
        />
      );
    }

    if (screen === "sequence" && secret) {
      return (
        <SequenceSetup
          offer={route.offer}
          onSave={(keys) => vault.setSecretSequence(keys)}
          // Leaving the offer without saving remembers the skip; "Key sequence" in the menu still changes it.
          // ponytail: a failed save just offers again next time.
          onDone={route.offer ? () => void vault.skipSequenceOffer().then(cancel, cancel) : cancel}
        />
      );
    }

    if (secret) {
      // Same screens as the main vault; only the Vault menu differs.
      return (
        <Home
          key="secret"
          secret
          entries={secret.entries}
          menuItems={[
            ...(movable.length > 0 ? [{ label: "Move entry in", run: () => show("move-in") }] : []),
            { label: "Key sequence", run: () => show("sequence") },
            {
              label: secret.plainLook ? "Colored look" : "Plain look",
              // ponytail: a failed save just leaves the look as it was.
              run: () => void vault.setSecretPlainLook(!secret.plainLook).catch(() => {}),
            },
            { label: "Leave", run: () => vault.closeSecret() },
          ]}
          onAdd={() => show("add")}
          onBackup={cancel}
          onExport={cancel}
          onImport={cancel}
          onRestore={cancel}
          onChangeMaster={cancel}
          onLock={lock}
          saved={route.saved}
          onDismissSaved={route.saved ? cancel : undefined}
          onUpdate={async (id, fields) => {
            await vault.secretUpdate(id, fields);
            returnHome(true);
          }}
          onDelete={(id) => vault.secretRemove(id)}
          onTogglePin={(id) => vault.secretTogglePin(id)}
        />
      );
    }

    return (
      <Home
        key="main"
        onSecret={() => show("secret-gate")}
        secretSequence={vault.secretSequence()}
        onAgentActivity={process.platform === "win32" ? undefined : () => show("agent-activity")}
        backupNotice={vault.getBackupNotice()}
        entries={session.payload.entries}
        onAdd={() => show("add")}
        onBackup={() => show("backup")}
        onExport={() => show("export")}
        onImport={() => show("import")}
        onRestore={() => show("restore")}
        onChangeMaster={() => show("change-master")}
        onLock={lock}
        saved={route.saved}
        onDismissSaved={route.saved ? cancel : undefined}
        onUpdate={async (id, fields) => {
          await vault.update(id, fields);
          returnHome(true);
        }}
        onDelete={(id) => vault.remove(id)}
        onTogglePin={(id) => vault.togglePin(id)}
        history={{
          versions: session.payload.versions ?? [],
          deleted: deletedVersions(session.payload),
          restore: (version) => vault.restoreVersion(version),
        }}
        attachments={{
          attach: (id, path) => vault.attach(id, path),
          save: (id, aid, path) => vault.saveAttachment(id, aid, path),
          remove: (id, aid) => vault.removeAttachment(id, aid),
        }}
      />
    );
  }
}
