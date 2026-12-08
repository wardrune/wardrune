import { type ReactNode, useRef, useState } from "react";
import { Box, Text } from "ink";
import { useInput } from "./useInput.js";
import { Action } from "./Action.js";
import { Busy, Frame } from "./Frame.js";
import { theme } from "./theme.js";

export function ConfirmAction({
  title,
  label,
  pendingMessage,
  failureMessage,
  children,
  onConfirm,
  onCancel,
  onError,
  onLock,
}: {
  title: string;
  label: string;
  pendingMessage: string;
  failureMessage: string;
  children: ReactNode;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
  onError?: (message: string) => void;
  onLock?: () => void;
}) {
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    if (pending.current) {
      return;
    }
    // Ink can deliver another input event before React renders the busy state.
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
    } catch (err) {
      pending.current = false;
      setBusy(false);
      const message = err instanceof Error ? err.message : failureMessage;
      (onError ?? setError)(message);
    }
  };

  const cancel = () => {
    if (!pending.current) {
      onCancel();
    }
  };
  const lock = () => {
    if (!pending.current) {
      onLock?.();
    }
  };
  const submit = () => void confirm();

  useInput((input, key) => {
    if (key.escape || input === "n") {
      cancel();
    } else if (key.return || input === "y") {
      submit();
    } else if (input === "l") {
      lock();
    }
  });

  return (
    <Frame
      title={title}
      footer={`Enter/y ${label.toLowerCase()}  Esc/n cancel${onLock ? "  l lock" : ""}`}
    >
      {children}
      <Box marginTop={1} gap={2}>
        <Action label={label} variant="danger" onClick={submit} />
        <Action label="Cancel" variant="ghost" onClick={cancel} />
        {onLock ? <Action label="Lock" variant="ghost" onClick={lock} /> : null}
      </Box>
      {error ? (
        <Box marginTop={1}>
          <Text color={theme.danger}>✗ {error}</Text>
        </Box>
      ) : null}
      {busy ? (
        <Box marginTop={1}>
          <Busy label={pendingMessage} />
        </Box>
      ) : null}
    </Frame>
  );
}
