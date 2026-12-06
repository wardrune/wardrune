import { Text, useApp, useInput } from "ink";
import { useEffect, useState } from "react";
import { sendToIPhone } from "../qrHelper.js";
import type { KeyReleaseResult } from "../qrListener.js";
import { QrTransferError } from "../qrTransfer.js";
import type { VaultEntry } from "../types.js";
import { Action } from "./Action.js";
import { Frame } from "./Frame.js";
import { Field, TextInput } from "./TextInput.js";
import { theme } from "./theme.js";

const results: Record<KeyReleaseResult, string> = {
  received: "iPhone read the QR. Tap Add on the phone to save the password.",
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
  entry: Extract<VaultEntry, { type: "password" }>;
  secret?: boolean;
  onBack: () => void;
  onLock: () => void;
}) {
  const { exit } = useApp();
  const [code, setCode] = useState("");
  const [submittedCode, setSubmittedCode] = useState<string | null>(null);
  const [showingQR, setShowingQR] = useState(false);
  const [result, setResult] = useState<KeyReleaseResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    if (submittedCode || code.length !== 8) return;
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
    <Frame title="Send to iPhone" footer="Enter show QR  Esc back  l lock  q quit">
      {error ? (
        <Text color={theme.danger}>✗ {error}</Text>
      ) : result ? (
        <Text>{results[result]}</Text>
      ) : submittedCode ? (
        <Text>
          {showingQR
            ? "On iPhone, tap Scan password and scan the Mac window."
            : "Preparing the QR…"}
        </Text>
      ) : (
        <>
          <Text>Open Receive password on iPhone and enter its eight-digit code.</Text>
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
