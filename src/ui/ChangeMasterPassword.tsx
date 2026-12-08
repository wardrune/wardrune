import { useState } from "react";
import type { Factor } from "../types.js";
import type { FactorInput } from "../vault.js";
import { Box, Text } from "ink";
import { useInput } from "./useInput.js";
import { MASTER_PASSWORD_TOO_SHORT, MIN_MASTER_PASSWORD_LENGTH } from "../password.js";
import { Busy, Frame } from "./Frame.js";
import { Field, TextInput } from "./TextInput.js";
import { theme } from "./theme.js";

type FieldName = "current" | "next" | "confirm" | "keyfile" | "yubikey";

const FIELDS: FieldName[] = ["current", "next", "confirm", "keyfile", "yubikey"];

export function ChangeMasterPassword({
  onCancel,
  onSave,
  factors = [],
  onCurrentSubmit,
}: {
  onCancel: () => void;
  /** Enter in the current field; the screen carries on to the next field either way. */
  onCurrentSubmit?: (value: string) => void;
  onSave: (
    currentPassword: string,
    newPassword: string,
    factors: FactorInput,
  ) => void | Promise<void>;
  /** Second factors on now; the fields start from them so a plain change keeps them. */
  factors?: Factor[];
}) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [keyfile, setKeyfile] = useState(
    factors.includes("keyfile") ? (process.env.WARDRUNE_KEYFILE ?? "") : "",
  );
  const [yubikey, setYubikey] = useState(factors.includes("yubikey") ? "y" : "");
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
    // A blank field must not quietly drop a keyfile the vault uses now.
    if (factors.includes("keyfile") && !keyfile.trim()) {
      setError('Enter the keyfile path, or "none" to stop using one');
      setField("keyfile");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSave(current, next, {
        keyfile: keyfile.trim() === "none" ? undefined : keyfile.trim() || undefined,
        yubikey: yubikey.trim().toLowerCase() === "y",
      });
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
      <Text dimColor>Optional: keyfile path, and y to also need your YubiKey (slot 2).</Text>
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
            onSubmit={() => {
              onCurrentSubmit?.(current);
              setField("next");
            }}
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
        <Field label="keyfile" active={field === "keyfile"}>
          <TextInput
            value={keyfile}
            onChange={(value) => {
              setKeyfile(value);
              setError(null);
            }}
            focus={field === "keyfile" && !busy}
            onSubmit={() => {
              void submit();
            }}
          />
        </Field>
        <Field label="yubikey" active={field === "yubikey"}>
          <TextInput
            value={yubikey}
            onChange={(value) => {
              setYubikey(value);
              setError(null);
            }}
            focus={field === "yubikey" && !busy}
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
