import { existsSync } from "node:fs";
import { useState } from "react";
import { Box, Text, useInput } from "ink";
import { Action } from "./Action.js";
import { Frame } from "./Frame.js";
import { Field, TextInput } from "./TextInput.js";
import { theme } from "./theme.js";

type FieldName = "path" | "master";

const WARNING = "This file will contain every secret in plain text.";

export function Export({
  defaultPath,
  onCancel,
  onExport,
  fileExists = existsSync,
}: {
  defaultPath: string;
  onCancel: () => void;
  onExport: (
    destPath: string,
    masterPassword: string,
    options: { force: boolean },
  ) => void | Promise<void>;
  fileExists?: (filePath: string) => boolean;
}) {
  const [dest, setDest] = useState(defaultPath);
  const [master, setMaster] = useState("");
  const [field, setField] = useState<FieldName>("path");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [overwrite, setOverwrite] = useState(false);

  const trimmed = dest.trim();

  const write = async () => {
    if (busy) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onExport(trimmed, master, { force: overwrite });
    } catch (err) {
      setBusy(false);
      setConfirming(false);
      setMaster("");
      setField("master");
      setError(err instanceof Error ? err.message : "Could not write export");
    }
  };

  const review = () => {
    if (busy) {
      return;
    }
    if (!trimmed) {
      setError("Path cannot be empty");
      setField("path");
      return;
    }
    if (!master) {
      setError("Enter your master password");
      setField("master");
      return;
    }
    setError(null);
    setOverwrite(fileExists(trimmed));
    setConfirming(true);
  };

  useInput((input, key) => {
    if (busy) {
      return;
    }
    if (confirming) {
      if (key.escape || input === "n") {
        setConfirming(false);
        return;
      }
      if (key.return || input === "y") {
        void write();
      }
      return;
    }
    if (key.escape) {
      onCancel();
      return;
    }
    if (key.tab || key.downArrow) {
      setField((current) => (current === "path" ? "master" : "path"));
      return;
    }
    if (key.upArrow) {
      setField((current) => (current === "master" ? "path" : "master"));
    }
  });

  if (confirming) {
    return (
      <Frame
        title="Export"
        footer={overwrite ? "Enter/y overwrite  Esc/n cancel" : "Enter/y export  Esc/n cancel"}
      >
        <Text color={theme.danger}>{WARNING}</Text>
        <Box marginTop={1}>
          <Text dimColor>{trimmed}</Text>
        </Box>
        <Box marginTop={1}>
          <Text>
            {overwrite
              ? "The file already exists. Overwrite it with every secret in plain text?"
              : "Write every entry to this file in plain text?"}
          </Text>
        </Box>
        <Box marginTop={1} gap={2}>
          <Action
            label={overwrite ? "Overwrite" : "Export"}
            variant="danger"
            onClick={() => {
              void write();
            }}
          />
          <Action
            label="Cancel"
            variant="ghost"
            onClick={() => {
              if (!busy) {
                setConfirming(false);
              }
            }}
          />
        </Box>
        {busy ? (
          <Box marginTop={1}>
            <Text dimColor>Writing export…</Text>
          </Box>
        ) : null}
      </Frame>
    );
  }

  return (
    <Frame title="Export" footer="Tab switch field  Enter continue  Esc cancel">
      <Text color={theme.danger}>{WARNING}</Text>
      <Box marginTop={1}>
        <Text dimColor>Re-enter the master password. Nothing is written until you confirm.</Text>
      </Box>
      <Box flexDirection="column" marginTop={1}>
        <Field label="path" active={field === "path"}>
          <TextInput
            value={dest}
            onChange={(value) => {
              setDest(value);
              setError(null);
            }}
            focus={field === "path" && !busy}
            onSubmit={() => setField("master")}
          />
        </Field>
        <Field label="master" active={field === "master"}>
          <TextInput
            value={master}
            onChange={(value) => {
              setMaster(value);
              setError(null);
            }}
            mask
            focus={field === "master" && !busy}
            onSubmit={review}
          />
        </Field>
      </Box>
      {error ? (
        <Box marginTop={1}>
          <Text color={theme.danger}>{error}</Text>
        </Box>
      ) : null}
    </Frame>
  );
}
