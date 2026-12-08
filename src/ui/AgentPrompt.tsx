import { Box, Text } from "ink";
import { useInput } from "./useInput.js";
import { useRef, useState } from "react";
import { type AgentPrompt as Prompt, LEASE_CHOICES } from "../agentGate.js";
import { ConfirmAction } from "./ConfirmAction.js";
import { FILL_ARM_MS } from "./FillPrompt.js";
import { theme } from "./theme.js";

/** An AI agent asked to use a credential; the user picks how long to allow it, or denies. */
export function AgentPrompt({ prompt, onLock }: { prompt: Prompt; onLock: () => void }) {
  const [index, setIndex] = useState(0);
  const shownAt = useRef(Date.now());
  const count = LEASE_CHOICES.length;

  useInput((_input, key) => {
    if (key.upArrow) setIndex((current) => (current - 1 + count) % count);
    if (key.downArrow) setIndex((current) => (current + 1) % count);
  });

  return (
    <ConfirmAction
      title="Agent request"
      label="Allow"
      pendingMessage="Allowing"
      failureMessage="Could not allow"
      onConfirm={() => {
        if (Date.now() - shownAt.current < FILL_ARM_MS) {
          throw new Error("Prompt just opened; check the request, then confirm again");
        }
        prompt.answer(LEASE_CHOICES[index].ms);
      }}
      onCancel={() => prompt.answer(null)}
      onLock={onLock}
    >
      <Text>An AI agent asks to use a credential:</Text>
      <Text color={theme.accent} bold>
        {prompt.name}
      </Text>
      <Text>
        {prompt.method} {prompt.origin}
        {prompt.path}
        {prompt.query}
      </Text>
      <Box marginTop={1} flexDirection="column">
        {LEASE_CHOICES.map((choice, i) => (
          <Text key={choice.label} inverse={i === index}>
            {i === index ? "› " : "  "}
            {choice.label}
          </Text>
        ))}
      </Box>
      <Box marginTop={1}>
        <Text dimColor>
          The agent never sees the value. A lease covers any {prompt.method} to this origin with
          this entry, and ends when Wardrune locks.
        </Text>
      </Box>
    </ConfirmAction>
  );
}
