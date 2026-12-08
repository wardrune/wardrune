import { Box, Text } from "ink";
import { useInput } from "./useInput.js";
import { useRef, useState } from "react";
import { formatSequence, keyName, sequenceProblem } from "../secretSequence.js";
import { Action } from "./Action.js";
import { Busy, Frame } from "./Frame.js";
import { theme } from "./theme.js";

type Step = "offer" | "record" | "confirm" | "done";

const MAX_KEYS = 16;

/** Inner vault only: record a new key sequence twice, save it, show it back once. */
export function SequenceSetup({
  offer = false,
  onSave,
  onDone,
}: {
  /** Ask first (the vault still uses the built-in sequence); Esc skips. */
  offer?: boolean;
  onSave: (keys: string[]) => Promise<void>;
  onDone: () => void;
}) {
  // Keys can arrive faster than renders, so handlers read and write this ref, not render state.
  const live = useRef({
    step: (offer ? "offer" : "record") as Step,
    keys: [] as string[],
    first: [] as string[],
    busy: false,
  });
  const [, rerender] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: Partial<typeof live.current>) => {
    live.current = { ...live.current, ...patch };
    rerender((count) => count + 1);
  };
  const { step, keys, first, busy } = live.current;

  const next = async () => {
    const { step, keys, first } = live.current;
    if (step === "record") {
      const problem = sequenceProblem(keys);
      if (problem) {
        setError(problem);
        return;
      }
      set({ first: keys, keys: [], step: "confirm" });
      return;
    }
    if (keys.join(" ") !== first.join(" ")) {
      setError("Sequences do not match. Record it again.");
      set({ keys: [], step: "record" });
      return;
    }
    set({ busy: true });
    try {
      await onSave(keys);
      set({ busy: false, step: "done" });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save");
      set({ busy: false });
    }
  };

  useInput((input, key) => {
    const { step, keys, busy } = live.current;
    if (busy) return;
    if (step === "offer" || step === "done") {
      if (key.escape || (step === "done" && key.return)) onDone();
      else if (key.return) set({ step: "record" });
      return;
    }
    if (key.escape) {
      onDone();
      return;
    }
    if (key.return) {
      void next();
      return;
    }
    if (key.backspace || key.delete) {
      set({ keys: keys.slice(0, -1) });
      return;
    }
    const name = keyName(input, key);
    if (key.ctrl || key.meta || !/^([a-z]|up|down|left|right)$/.test(name)) return;
    setError(null);
    if (keys.length < MAX_KEYS) set({ keys: [...keys, name] });
  });

  if (step === "offer") {
    return (
      <Frame title="Key sequence" footer="Enter record  Esc skip">
        <Text>This vault still opens with the built-in key sequence.</Text>
        <Text dimColor>Anyone who reads Wardrune's source knows it. Record your own?</Text>
        <Box marginTop={1} gap={2}>
          <Action label="Record" onClick={() => set({ step: "record" })} />
          <Action label="Skip" variant="ghost" onClick={onDone} />
        </Box>
      </Frame>
    );
  }

  if (step === "done") {
    return (
      <Frame title="Key sequence" footer="Enter done">
        <Text color={theme.success}>✓ Saved. From the entry list, press:</Text>
        <Box marginTop={1}>
          <Text bold>{formatSequence(first)}</Text>
        </Box>
        <Box flexDirection="column" marginTop={1}>
          <Text dimColor>Write it down by hand and keep it with your emergency kit.</Text>
          <Text dimColor>
            Forgot it? Enter this vault's passphrase as the current password on Change master
            password.
          </Text>
        </Box>
      </Frame>
    );
  }

  return (
    <Frame title="Key sequence" footer="arrows/a–z record  Backspace undo  Enter next  Esc cancel">
      <Text>{step === "record" ? "Press the new sequence." : "Press it again to confirm."}</Text>
      <Text dimColor>At least 6 arrow keys including ← or →, then up to 4 letters.</Text>
      <Box marginTop={1}>
        <Text bold>{keys.length > 0 ? formatSequence(keys) : " "}</Text>
      </Box>
      {error ? (
        <Box marginTop={1}>
          <Text color={theme.danger}>✗ {error}</Text>
        </Box>
      ) : null}
      {busy ? (
        <Box marginTop={1}>
          <Busy label="Saving…" />
        </Box>
      ) : null}
    </Frame>
  );
}
