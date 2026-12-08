import { useState } from "react";
import type { Factor } from "../types.js";
import { Box, Text } from "ink";
import { useInput } from "./useInput.js";
import { Action } from "./Action.js";
import { Busy, Frame } from "./Frame.js";
import { Field, TextInput } from "./TextInput.js";
import { theme } from "./theme.js";

export function Unlock({
  onUnlock,
  onRestore,
  factors = [],
}: {
  onUnlock: (password: string, keyfile: string) => void | Promise<void>;
  onRestore: () => void;
  /** Second factors the vault file asks for; a keyfile adds a path field. */
  factors?: Factor[];
}) {
  const needsKeyfile = factors.includes("keyfile");
  const [password, setPassword] = useState("");
  const [keyfile, setKeyfile] = useState(process.env.WARDRUNE_KEYFILE ?? "");
  const [field, setField] = useState<"password" | "keyfile">("password");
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
      await onUnlock(password, keyfile);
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
    if (needsKeyfile && (key.tab || key.upArrow || key.downArrow)) {
      setField((current) => (current === "password" ? "keyfile" : "password"));
    }
  });

  return (
    <Frame centered title="Unlock" footer="Enter unlock  Ctrl+R restore  Ctrl+C quit">
      <Field label="password" active={field === "password"}>
        <TextInput
          value={password}
          onChange={(value) => {
            setPassword(value);
            setError(null);
          }}
          mask
          focus={field === "password" && !busy}
          onSubmit={() => {
            void submit();
          }}
        />
      </Field>
      {needsKeyfile ? (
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
      ) : null}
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
          <Busy label={factors.includes("yubikey") ? "Touch your YubiKey…" : "Opening vault…"} />
        </Box>
      ) : null}
    </Frame>
  );
}
