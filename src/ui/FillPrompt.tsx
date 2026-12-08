import { useRef, useState } from "react";
import { Box, Text } from "ink";
import { useInput } from "./useInput.js";
import type { FillPrompt as Prompt } from "../fillSocket.js";
import { ConfirmAction } from "./ConfirmAction.js";
import { theme } from "./theme.js";

/** Keys in this window after the prompt appears were meant for the screen it replaced. */
export const FILL_ARM_MS = 1_000;

/** The browser asked to fill a login; the user picks the entry or denies. */
export function FillPrompt({ prompt, onLock }: { prompt: Prompt; onLock: () => void }) {
  const [index, setIndex] = useState(0);
  const shownAt = useRef(Date.now());
  const count = prompt.matches.length;

  useInput((_input, key) => {
    if (key.upArrow) setIndex((current) => (current - 1 + count) % count);
    if (key.downArrow) setIndex((current) => (current + 1) % count);
  });

  return (
    <ConfirmAction
      title="Browser fill"
      label="Fill"
      pendingMessage="Filling"
      failureMessage="Fill failed"
      onConfirm={() => {
        if (Date.now() - shownAt.current < FILL_ARM_MS) {
          throw new Error("Prompt just opened; check the site, then confirm again");
        }
        prompt.answer(prompt.matches[index].id);
      }}
      onCancel={() => prompt.answer(null)}
      onLock={onLock}
    >
      <Text>Your browser asks to fill a login on:</Text>
      <Text color={theme.accent} bold>
        {prompt.origin}
      </Text>
      {prompt.origin.startsWith("http:") ? (
        <Text color={theme.danger}>Not https: the password is sent unencrypted.</Text>
      ) : null}
      <Box marginTop={1} flexDirection="column">
        {prompt.matches.map((entry, i) => (
          <Text key={entry.id} inverse={i === index}>
            {i === index ? "› " : "  "}
            {entry.name} <Text color={theme.label}>{entry.username}</Text>
          </Text>
        ))}
      </Box>
      <Box marginTop={1}>
        <Text dimColor>Only fill if you just clicked Wardrune in your browser on this site.</Text>
      </Box>
    </ConfirmAction>
  );
}
