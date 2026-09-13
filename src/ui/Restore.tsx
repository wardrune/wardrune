import { useState } from "react";
import { Box, Text, useInput } from "ink";
import { Action } from "./Action.js";
import { Frame } from "./Frame.js";
import { Field, TextInput } from "./TextInput.js";
import { theme } from "./theme.js";

export function Restore({
  defaultPath,
  overwrite,
  onCancel,
  onRestore,
}: {
  defaultPath: string;
  overwrite: boolean;
  onCancel: () => void;
  onRestore: (srcPath: string, options: { force: boolean }) => void | Promise<void>;
}) {
  const [src, setSrc] = useState(defaultPath);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const trimmed = src.trim();

  const runRestore = async (force: boolean) => {
    if (busy) {
      return;
    }
    if (!trimmed) {
      setError("Path cannot be empty");
      setConfirming(false);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onRestore(trimmed, { force });
    } catch (err) {
      setBusy(false);
      setConfirming(false);
      setError(err instanceof Error ? err.message : "Could not restore vault");
    }
  };

  const submitPath = () => {
    if (busy) {
      return;
    }
    if (!trimmed) {
      setError("Path cannot be empty");
      return;
    }
    if (overwrite) {
      setError(null);
      setConfirming(true);
      return;
    }
    void runRestore(false);
  };

  useInput(
    (input, key) => {
      if (key.escape) {
        if (confirming && !busy) {
          setConfirming(false);
          return;
        }
        if (!busy) {
          onCancel();
        }
        return;
      }
      if (!confirming || busy) {
        return;
      }
      if (key.return || input === "y") {
        void runRestore(true);
        return;
      }
      if (input === "n") {
        setConfirming(false);
      }
    },
    { isActive: true },
  );

  if (confirming) {
    return (
      <Frame title="Restore vault" footer="Enter/y overwrite  Esc/n cancel">
        <Text color={theme.danger}>Overwrite the existing vault?</Text>
        <Box marginTop={1}>
          <Text dimColor>{trimmed}</Text>
        </Box>
        <Box marginTop={1}>
          <Text>This replaces the vault on disk. You will unlock with the backup password.</Text>
        </Box>
        <Box marginTop={1} gap={2}>
          <Action
            label="Overwrite"
            variant="danger"
            onClick={() => {
              void runRestore(true);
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
        {error ? (
          <Box marginTop={1}>
            <Text color={theme.danger}>{error}</Text>
          </Box>
        ) : null}
        {busy ? (
          <Box marginTop={1}>
            <Text dimColor>Restoring vault…</Text>
          </Box>
        ) : null}
      </Frame>
    );
  }

  return (
    <Frame title="Restore" footer="Enter restore  Esc cancel">
      <Text dimColor>
        {overwrite
          ? "Replace this vault with an encrypted backup. You will unlock afterward."
          : "Load an encrypted backup. You will unlock with its master password."}
      </Text>
      <Box flexDirection="column" marginTop={1}>
        <Field label="path" active>
          <TextInput
            value={src}
            onChange={(value) => {
              setSrc(value);
              setError(null);
            }}
            focus={!busy}
            onSubmit={submitPath}
          />
        </Field>
      </Box>
      {error ? (
        <Box marginTop={1}>
          <Text color={theme.danger}>{error}</Text>
        </Box>
      ) : null}
      {busy ? (
        <Box marginTop={1}>
          <Text dimColor>Restoring vault…</Text>
        </Box>
      ) : null}
    </Frame>
  );
}
