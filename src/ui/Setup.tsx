import { useState } from "react";
import { Box, Text, useInput } from "ink";
import { Frame } from "./Frame.js";
import { Field, TextInput } from "./TextInput.js";
import { theme } from "./theme.js";

export function Setup({
  onCreated,
}: {
  onCreated: (password: string) => void | Promise<void>;
}) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [field, setField] = useState<"password" | "confirm">("password");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (busy) {
      return;
    }
    if (!password) {
      setError("Master password cannot be empty");
      return;
    }
    if (password !== confirm) {
      setError("Passwords do not match");
      setField("confirm");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onCreated(password);
    } catch (err) {
      setBusy(false);
      setError(err instanceof Error ? err.message : "Could not create vault");
    }
  };

  useInput((_input, key) => {
    if (key.tab || key.downArrow || key.upArrow) {
      setField((current) => (current === "password" ? "confirm" : "password"));
    }
  });

  return (
    <Frame title="Create vault" footer="Tab switch field  Enter create  Ctrl+C quit">
      <Text dimColor>If you forget it, the vault cannot be recovered.</Text>
      <Box flexDirection="column" marginTop={1} gap={0}>
        <Field label="password" active={field === "password"}>
          <TextInput
            value={password}
            onChange={(value) => {
              setPassword(value);
              setError(null);
            }}
            mask
            focus={field === "password" && !busy}
            onSubmit={() => setField("confirm")}
          />
        </Field>
        <Field label="confirm" active={field === "confirm"}>
          <TextInput
            value={confirm}
            onChange={(value) => {
              setConfirm(value);
              setError(null);
            }}
            mask
            focus={field === "confirm" && !busy}
            onSubmit={() => {
              void submit();
            }}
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
          <Text dimColor>Sealing vault…</Text>
        </Box>
      ) : null}
    </Frame>
  );
}
