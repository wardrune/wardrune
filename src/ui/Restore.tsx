import { useRef, useState } from "react";
import { Box, Text } from "ink";
import { useInput } from "./useInput.js";
import { ConfirmAction } from "./ConfirmAction.js";
import { Busy, Frame } from "./Frame.js";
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
  const pending = useRef(false);

  const trimmed = src.trim();

  const submitPath = async () => {
    if (pending.current) {
      return;
    }
    if (!trimmed) {
      setError("Path cannot be empty");
      return;
    }
    setError(null);
    if (overwrite) {
      setConfirming(true);
      return;
    }
    pending.current = true;
    setBusy(true);
    try {
      await onRestore(trimmed, { force: false });
    } catch (err) {
      pending.current = false;
      setBusy(false);
      setError(err instanceof Error ? err.message : "Could not restore vault");
    }
  };

  useInput(
    (_input, key) => {
      if (key.escape && !pending.current) {
        onCancel();
      }
    },
    { isActive: !confirming },
  );

  if (confirming) {
    return (
      <ConfirmAction
        title="Restore vault"
        label="Overwrite"
        pendingMessage="Restoring vault…"
        failureMessage="Could not restore vault"
        onConfirm={() => onRestore(trimmed, { force: true })}
        onCancel={() => setConfirming(false)}
        onError={(message) => {
          setConfirming(false);
          setError(message);
        }}
      >
        <Text color={theme.danger}>Overwrite the existing vault?</Text>
        <Box marginTop={1}>
          <Text dimColor>{trimmed}</Text>
        </Box>
        <Box marginTop={1}>
          <Text>This replaces the vault on disk. You will unlock with the backup password.</Text>
        </Box>
      </ConfirmAction>
    );
  }

  return (
    <Frame centered title="Restore" footer="Enter restore  Esc cancel">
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
            onSubmit={() => void submitPath()}
          />
        </Field>
      </Box>
      {error ? (
        <Box marginTop={1}>
          <Text color={theme.danger}>✗ {error}</Text>
        </Box>
      ) : null}
      {busy ? (
        <Box marginTop={1}>
          <Busy label="Restoring vault…" />
        </Box>
      ) : null}
    </Frame>
  );
}
