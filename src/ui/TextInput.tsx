import type { ReactNode } from "react";
import { Box, Text, useInput } from "ink";
import { theme } from "./theme.js";

export function TextInput({
  value,
  onChange,
  onSubmit,
  mask = false,
  multiline = false,
  focus,
}: {
  value: string;
  onChange: (value: string) => void;
  onSubmit?: () => void;
  mask?: boolean;
  multiline?: boolean;
  focus: boolean;
}) {
  useInput(
    (input, key) => {
      // Mouse stdin PassThrough sometimes delivers Enter as raw \r/\n
      // without key.return — treat those as Enter too.
      if (key.return || input === "\r" || input === "\n") {
        if (multiline) {
          onChange(value + "\n");
          return;
        }
        onSubmit?.();
        return;
      }
      if (key.backspace || key.delete) {
        onChange(value.slice(0, -1));
        return;
      }
      if (
        key.upArrow ||
        key.downArrow ||
        key.leftArrow ||
        key.rightArrow ||
        key.tab ||
        key.escape ||
        key.ctrl ||
        key.meta
      ) {
        return;
      }
      if (input.startsWith("[<")) {
        return;
      }
      if (input) {
        onChange(value + input);
      }
    },
    { isActive: focus },
  );

  const shown = mask ? "•".repeat(value.length) : value;
  return (
    <Text>
      {shown}
      {focus ? <Text color={theme.accent}>█</Text> : null}
    </Text>
  );
}

export function Field({
  label,
  children,
  active,
}: {
  label: string;
  children: ReactNode;
  active?: boolean;
}) {
  return (
    <Box>
      <Box width={12}>
        <Text color={active ? theme.accent : theme.label}>{label}</Text>
      </Box>
      <Box>{children}</Box>
    </Box>
  );
}
