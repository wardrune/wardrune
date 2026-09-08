import { useEffect, useState } from "react";
import { Setup } from "./Setup.js";
import { Unlock } from "./Unlock.js";
import { Home } from "./Home.js";
import { AddEntry } from "./AddEntry.js";
import { enableMouseTracking, disableMouseTracking } from "./mouse.js";
import {
  addEntry,
  createVault,
  loadVault,
  saveVault,
  updateEntry,
  vaultExists,
} from "../vault.js";
import type { VaultSession } from "../types.js";

type Screen = "setup" | "unlock" | "home" | "add";

export function App() {
  const [screen, setScreen] = useState<Screen>(
    vaultExists() ? "unlock" : "setup",
  );
  const [session, setSession] = useState<VaultSession | null>(null);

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

  return (
    <Home
      entries={session.payload.entries}
      onAdd={() => setScreen("add")}
      onUpdate={async (id, fields) => {
        const next = updateEntry(session, id, fields);
        await saveVault(next);
        setSession(next);
      }}
    />
  );
}
