import { Box, Text } from "ink";
import { useInput } from "./useInput.js";
import { useState } from "react";
import type { AgentLogItem } from "../types.js";
import { Frame } from "./Frame.js";
import { fitRows, listStatus, visibleWindow, wrappedLines } from "./list.js";
import { theme } from "./theme.js";
import { useTerminalSize } from "./useTerminalSize.js";

/** Agent Broker audit log (approved, denied and unanswered uses), newest first. Names, origins and paths only; never values. */
export function AgentActivity({
  log,
  onBack,
  onLock,
}: {
  log: readonly AgentLogItem[];
  onBack: () => void;
  onLock: () => void;
}) {
  // `seq` is the position in the append-only log: a key that never repeats.
  const items = log.map((item, seq) => ({ ...item, seq })).reverse();
  const [selected, setSelected] = useState(0);
  const { rows, columns } = useTerminalSize();
  const footer = "↑↓ scroll  Esc back  l lock";
  const size = fitRows(rows, 6 + wrappedLines(footer, columns && columns - 2)) ?? items.length;
  const { start, end } = visibleWindow(items.length, selected, size);

  useInput((input, key) => {
    if (key.escape) onBack();
    else if (input === "l") onLock();
    else if (key.upArrow) setSelected((index) => Math.max(0, index - 1));
    else if (key.downArrow)
      setSelected((index) => Math.min(Math.max(items.length - 1, 0), index + 1));
  });

  return (
    <Frame
      title="Agent activity"
      status={items.length ? listStatus(selected, items.length, start, end) : undefined}
      footer={footer}
    >
      {items.length === 0 ? (
        <Text dimColor>No agent requests yet.</Text>
      ) : (
        <Box flexDirection="column">
          {items.slice(start, end).map((item, offset) => (
            <Text key={item.seq} inverse={start + offset === selected} wrap="truncate-end">
              <Text dimColor>{item.at.slice(0, 16).replace("T", " ")} </Text>
              <Text color={theme.accent}>{item.name}</Text> {item.method}{" "}
              {item.method === "SSH" ? item.path : `${item.origin}${item.path}`}{" "}
              {item.via === "denied" || item.via === "timeout" || item.via === "blocked" ? (
                <Text color={theme.danger}>
                  {item.via === "denied"
                    ? "denied"
                    : item.via === "blocked"
                      ? "outside limits"
                      : "no answer"}
                </Text>
              ) : (
                <>
                  {item.method === "SSH" ? (
                    <Text color={theme.success}>signed</Text>
                  ) : (
                    <Text color={item.status && item.status < 400 ? theme.success : theme.danger}>
                      {item.status ?? "failed"}
                    </Text>
                  )}
                  <Text dimColor> {item.via === "lease" ? "lease" : "approved"}</Text>
                </>
              )}
            </Text>
          ))}
        </Box>
      )}
    </Frame>
  );
}
