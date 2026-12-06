import { useState } from "react";
import { Box, Text, useInput } from "ink";
import { Action } from "./Action.js";
import { Busy, Frame } from "./Frame.js";
import { Field, TextInput } from "./TextInput.js";
import { theme } from "./theme.js";

export function Unlock({
  onUnlock,
  onRestore,
}: {
  onUnlock: (password: string) => void | Promise<void>;
  onRestore: () => void;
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

  useInput((input, key) => {
    if (!busy && key.ctrl && input === "r") {
      onRestore();
    }
  });

  return (
    <Frame centered title="Unlock" footer="Enter unlock  Ctrl+R restore  Ctrl+C quit">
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
      <Box marginTop={1} gap={2}>
        <Action label="Unlock" onClick={() => void submit()} />
        <Action
          label="Restore"
          variant="ghost"
          onClick={() => {
            if (!busy) {
              onRestore();
            }
          }}
        />
      </Box>
      {error ? (
        <Box marginTop={1}>
          <Text color={theme.danger}>✗ {error}</Text>
        </Box>
      ) : null}
      {busy ? (
        <Box marginTop={1}>
          <Busy label="Opening vault…" />
        </Box>
      ) : null}
    </Frame>
  );
}
