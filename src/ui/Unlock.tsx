import { useState } from "react";
import { Box, Text } from "ink";
import { Frame } from "./Frame.js";
import { Field, TextInput } from "./TextInput.js";

export function Unlock({
  onUnlock,
}: {
  onUnlock: (password: string) => void | Promise<void>;
}) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (busy) {
      return;
    }
    if (!password) {
      setError("Enter your master password");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onUnlock(password);
    } catch (err) {
      setBusy(false);
      setPassword("");
      setError(err instanceof Error ? err.message : "Could not unlock vault");
    }
  };

  return (
    <Frame footer="Enter unlock  Ctrl+C quit">
      <Text>Unlock the vault.</Text>
      <Box marginTop={1}>
        <Field label="password" active>
          <TextInput
            value={password}
            onChange={(value) => {
              setPassword(value);
              setError(null);
            }}
            mask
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
          <Text dimColor>Opening vault…</Text>
        </Box>
      ) : null}
    </Frame>
  );
}
