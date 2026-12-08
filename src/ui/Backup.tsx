import { useState } from "react";
import { Box, Text } from "ink";
import { useInput } from "./useInput.js";
import { Busy, Frame } from "./Frame.js";
import { Field, TextInput } from "./TextInput.js";
import { theme } from "./theme.js";

export function Backup({
  defaultPath,
  onCancel,
  onSave,
}: {
  defaultPath: string;
  onCancel: () => void;
  onSave: (destPath: string) => void | Promise<void>;
}) {
  const [dest, setDest] = useState(defaultPath);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (busy) {
      return;
    }
    const trimmed = dest.trim();
    if (!trimmed) {
      setError("Path cannot be empty");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSave(trimmed);
    } catch (err) {
      setBusy(false);
      setError(err instanceof Error ? err.message : "Could not write backup");
    }
  };

  useInput((_input, key) => {
    if (key.escape) {
      onCancel();
    }
  });

  return (
    <Frame title="Backup" footer="Enter copy  Esc cancel">
      <Text dimColor>Copy the encrypted vault. The master password is not in the file.</Text>
      <Box flexDirection="column" marginTop={1}>
        <Field label="path" active>
          <TextInput
            value={dest}
            onChange={(value) => {
              setDest(value);
              setError(null);
            }}
            focus={!busy}
            onSubmit={() => {
              void submit();
            }}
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
          <Busy label="Copying vault…" />
        </Box>
      ) : null}
    </Frame>
  );
}
