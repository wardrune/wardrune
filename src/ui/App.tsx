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

type Screen = "setup" | "unlock" | "home" | "add" | "edit";

export function App() {
  const [screen, setScreen] = useState<Screen>(
    vaultExists() ? "unlock" : "setup",
  );
  const [session, setSession] = useState<VaultSession | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [resumeOpenId, setResumeOpenId] = useState<string | null>(null);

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

  const editing = session.payload.entries.find((entry) => entry.id === editingId);
  if (screen === "edit" && editing) {
    return (
      <AddEntry
        title="Edit entry."
        initial={{
          name: editing.name,
          username: editing.username,
          password: editing.password,
          url: editing.url,
        }}
        onCancel={() => {
          setResumeOpenId(editing.id);
          setScreen("home");
        }}
        onSave={async (fields) => {
          const next = updateEntry(session, editing.id, fields);
          await saveVault(next);
          setSession(next);
          setEditingId(null);
          setResumeOpenId(null);
          setScreen("home");
        }}
      />
    );
  }

  return (
    <Home
      entries={session.payload.entries}
      initialOpenId={resumeOpenId}
      onAdd={() => {
        setResumeOpenId(null);
        setScreen("add");
      }}
      onEdit={(id) => {
        setEditingId(id);
        setScreen("edit");
      }}
    />
  );
}
