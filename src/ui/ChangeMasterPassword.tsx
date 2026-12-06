import { useState } from "react";
import { Box, Text, useInput } from "ink";
import { MASTER_PASSWORD_TOO_SHORT, MIN_MASTER_PASSWORD_LENGTH } from "../password.js";
import { Busy, Frame } from "./Frame.js";
import { Field, TextInput } from "./TextInput.js";
import { theme } from "./theme.js";

type FieldName = "current" | "next" | "confirm";

const FIELDS: FieldName[] = ["current", "next", "confirm"];

export function ChangeMasterPassword({
  onCancel,
  onSave,
}: {
  onCancel: () => void;
  onSave: (currentPassword: string, newPassword: string) => void | Promise<void>;
}) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [field, setField] = useState<FieldName>("current");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (busy) {
      return;
    }
    if (!current) {
      setError("Enter your current master password");
      setField("current");
      return;
    }
    if (!next) {
      setError("New master password cannot be empty");
      setField("next");
      return;
    }
    if ([...next].length < MIN_MASTER_PASSWORD_LENGTH) {
      setError(MASTER_PASSWORD_TOO_SHORT);
      setField("next");
      return;
    }
    if (next !== confirm) {
      setError("Passwords do not match");
      setField("confirm");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSave(current, next);
    } catch (err) {
      setBusy(false);
      setCurrent("");
      setError(err instanceof Error ? err.message : "Could not change master password");
      setField("current");
    }
  };

  useInput((_input, key) => {
    if (key.escape) {
      if (!busy) {
        onCancel();
      }
      return;
    }
    if (key.tab || key.downArrow) {
      setField((currentField) => FIELDS[(FIELDS.indexOf(currentField) + 1) % FIELDS.length]);
      return;
    }
    if (key.upArrow) {
      setField(
        (currentField) =>
          FIELDS[(FIELDS.indexOf(currentField) - 1 + FIELDS.length) % FIELDS.length],
      );
    }
  });

  return (
    <Frame title="Change master password" footer="Tab switch field  Enter save  Esc cancel">
      <Text dimColor>Re-seals the vault. Old password will no longer unlock it.</Text>
      <Box flexDirection="column" marginTop={1} gap={0}>
        <Field label="current" active={field === "current"}>
          <TextInput
            value={current}
            onChange={(value) => {
              setCurrent(value);
              setError(null);
            }}
            mask
            focus={field === "current" && !busy}
            onSubmit={() => setField("next")}
          />
        </Field>
        <Field label="new" active={field === "next"}>
          <TextInput
            value={next}
            onChange={(value) => {
              setNext(value);
              setError(null);
            }}
            mask
            focus={field === "next" && !busy}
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
          <Text color={theme.danger}>✗ {error}</Text>
        </Box>
      ) : null}
      {busy ? (
        <Box marginTop={1}>
          <Busy label="Re-sealing vault…" />
        </Box>
      ) : null}
    </Frame>
  );
}
