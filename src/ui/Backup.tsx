import { useState } from "react";
import { Box, Text, useInput } from "ink";
import { Frame } from "./Frame.js";
import { Field, TextInput } from "./TextInput.js";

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
    <Frame footer="Enter copy  Esc cancel">
      <Text>Copy the encrypted vault to a file.</Text>
      <Text dimColor>
        The master password is not in the file. A private GitHub repo is a valid place to keep it.
      </Text>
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
          <Text color="red">{error}</Text>
        </Box>
      ) : null}
      {busy ? (
        <Box marginTop={1}>
          <Text dimColor>Copying vault…</Text>
        </Box>
      ) : null}
    </Frame>
  );
}
