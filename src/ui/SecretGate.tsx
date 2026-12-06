import { Box, Text, useInput } from "ink";
import { useState } from "react";
import { Frame } from "./Frame.js";
import { Field, TextInput } from "./TextInput.js";
import { theme } from "./theme.js";

/**
 * Passphrase prompt for the inner vault (see `src/secretSequence.ts`). Looks like
 * Unlock on purpose. A wrong passphrase or Esc goes back with no message.
 */
export function SecretGate({
  create,
  onOpen,
  onCancel,
}: {
  /** No inner vault yet: ask twice, then create it. */
  create: boolean;
  onOpen: (passphrase: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [value, setValue] = useState("");
  const [first, setFirst] = useState<string | null>(null);
  const [mismatch, setMismatch] = useState(false);
  const [busy, setBusy] = useState(false);

  useInput((_input, key) => {
    if (key.escape && !busy) onCancel();
  });

  const submit = async () => {
    if (busy || !value) return;
    if (create && first === null) {
      setFirst(value);
      setValue("");
      return;
    }
    if (create && first !== value) {
      setFirst(null);
      setValue("");
      setMismatch(true);
      return;
    }
    setBusy(true);
    try {
      await onOpen(value);
    } catch {
      onCancel();
    }
  };

  return (
    <Frame centered title="Unlock" footer="Enter unlock  Esc back">
      <Field label={create && first !== null ? "confirm" : "password"} active>
        <TextInput
          value={value}
          onChange={(next) => {
            setValue(next);
            setMismatch(false);
          }}
          mask
          focus={!busy}
          onSubmit={() => void submit()}
        />
      </Field>
      {mismatch ? (
        <Box marginTop={1}>
          <Text color={theme.danger}>✗ Passwords do not match</Text>
        </Box>
      ) : null}
    </Frame>
  );
}
