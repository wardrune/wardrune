import { Text, useApp } from "ink";
import { useInput } from "./useInput.js";
import { useEffect, useMemo, useState } from "react";
import { sendToIPhone } from "../qrHelper.js";
import type { KeyReleaseResult } from "../qrListener.js";
import { encodeBatch, encodeEntry, QrTransferError, type SendableEntry } from "../qrTransfer.js";
import { Action } from "./Action.js";
import { Frame } from "./Frame.js";
import { Field, TextInput } from "./TextInput.js";
import { theme } from "./theme.js";

const results: Record<KeyReleaseResult, string> = {
  received: "iPhone read the QR. Tap Add on the phone to save it.",
  expired: "Transfer expired. Start a new receive session on iPhone.",
  "too-many-attempts": "Too many incorrect codes. Start a new receive session on iPhone.",
  closed: "The Mac QR window closed.",
};

export function SendToIPhone({
  entry,
  secret = false,
  onBack,
  onLock,
}: {
  /** An array is Send all: every password and bookmark in one transfer. */
  entry: SendableEntry | readonly SendableEntry[];
  secret?: boolean;
  onBack: () => void;
  onLock: () => void;
}) {
  const { exit } = useApp();
  const batch = Array.isArray(entry) ? (entry as readonly SendableEntry[]) : null;
  const [code, setCode] = useState("");
  const [submittedCode, setSubmittedCode] = useState<string | null>(null);
  const [showingQR, setShowingQR] = useState(false);
  const [result, setResult] = useState<KeyReleaseResult | null>(null);
  const [failure, setError] = useState<string | null>(null);
  // Size check up front, so a bookmark with too many links fails before the code is typed.
  const tooLarge = useMemo(() => {
    if (batch?.length === 0) return "There are no passwords or bookmarks to send.";
    try {
      (batch ? encodeBatch(batch) : encodeEntry(entry as SendableEntry, secret)).fill(0);
      return null;
    } catch (err) {
      return err instanceof QrTransferError ? err.message : "Could not prepare this entry.";
    }
  }, [entry, batch, secret]);
  const error = tooLarge ?? failure;

  const submit = () => {
    if (error || submittedCode || code.length !== 8) return;
    setSubmittedCode(code);
    setCode("");
  };

  useEffect(() => {
    if (!submittedCode) return;
    const transfer = new AbortController();
    void sendToIPhone(entry, submittedCode, transfer.signal, () => setShowingQR(true), secret).then(
      (outcome) => {
        if (!transfer.signal.aborted) setResult(outcome);
      },
      (err: unknown) => {
        if (!transfer.signal.aborted) {
          setError(
            err instanceof QrTransferError ? err.message : "Could not start the local transfer.",
          );
        }
      },
    );
    return () => transfer.abort();
  }, [entry, submittedCode, secret]);

  useInput((input, key) => {
    if (key.escape) onBack();
    if (input === "l") onLock();
    if (input === "q") exit();
  });

  return (
    <Frame
      title={batch ? "Send all to iPhone" : "Send to iPhone"}
      footer="Enter show QR  Esc back  l lock  q quit"
    >
      {error ? (
        <Text color={theme.danger}>✗ {error}</Text>
      ) : result ? (
        <Text>
          {result === "received" && batch
            ? "iPhone read the QR. Tap Add on the phone to save them."
            : results[result]}
        </Text>
      ) : submittedCode ? (
        <Text>
          {showingQR ? "On iPhone, tap Scan QR and scan the Mac window." : "Preparing the QR…"}
        </Text>
      ) : (
        <>
          {batch ? (
            <Text>
              Sends {batch.length} {batch.length === 1 ? "entry" : "entries"} (passwords and
              bookmarks). Entries already on the iPhone are updated.
            </Text>
          ) : null}
          <Text>Open Receive on iPhone and enter its eight-digit code.</Text>
          <Field label="code" active>
            <TextInput
              value={code}
              onChange={(value) => setCode(value.replace(/[^0-9]/g, "").slice(0, 8))}
              focus
              mask
              onSubmit={submit}
            />
          </Field>
          {code.length === 8 ? <Action label="Show QR" onClick={submit} /> : null}
        </>
      )}
      <Action label={error || result ? "Back" : "Cancel"} onClick={onBack} />
    </Frame>
  );
}
