import { Box, Text } from "ink";
import { useInput } from "./useInput.js";
import { useMemo, useState } from "react";
import {
  expiresSoon,
  type HealthIssue,
  isExpired,
  MAX_PASSWORD_AGE_DAYS,
  type PasswordRating,
  passwordHealth,
  passwordRating,
} from "../health.js";
import type { VaultEntry } from "../types.js";
import { Frame } from "./Frame.js";
import { fitRows, listStatus, visibleWindow, wrappedLines } from "./list.js";
import { Clickable } from "./mouse.js";
import { theme } from "./theme.js";
import { useTerminalSize } from "./useTerminalSize.js";

const RATING_COLOR: Record<PasswordRating, string> = {
  bad: theme.danger,
  okay: theme.accent,
  great: theme.success,
};

/** Colored strength dot for a password entry, `!` for an API key expiring soon; two blank columns for anything else, to keep rows aligned. */
export function RatingDot({ entry, label }: { entry: VaultEntry; label?: boolean }) {
  if (entry.type === "apiKey" && expiresSoon(entry)) {
    const color = isExpired(entry) ? theme.danger : theme.accent;
    if (!label) return <Text color={color}>{"! "}</Text>;
    return <Text color={color}>{`  ! ${isExpired(entry) ? "expired" : "expires soon"}`}</Text>;
  }
  if (entry.type !== "password" || !entry.password) {
    return label ? null : <Text>{"  "}</Text>;
  }
  const rating = passwordRating(entry.password);
  return <Text color={RATING_COLOR[rating]}>{label ? `  ● ${rating}` : "● "}</Text>;
}

function reasons(issue: HealthIssue): string {
  return [
    issue.reusedWith.length > 0 ? `reused with ${issue.reusedWith.join(", ")}` : "",
    issue.weak ? "weak" : "",
    issue.oldDays !== undefined ? `${issue.oldDays} days old` : "",
    issue.expiredOn ? `expired ${issue.expiredOn}` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Reused, weak and old passwords, and expired API keys. Shows names and reasons only; Enter edits the entry. */
export function HealthCheck({
  entries,
  onEdit,
  onBack,
  onLock,
}: {
  entries: VaultEntry[];
  onEdit: (id: string) => void;
  onBack: () => void;
  onLock: () => void;
}) {
  const issues = useMemo(() => passwordHealth(entries), [entries]);
  const [selected, setSelected] = useState(0);
  const { rows, columns } = useTerminalSize();
  const footer = "↑↓ move  Enter edit  Esc back  l lock";
  const size = fitRows(rows, 7 + wrappedLines(footer, columns && columns - 2)) ?? issues.length;
  const { start, end } = visibleWindow(issues.length, selected, size);

  useInput((input, key) => {
    if (key.escape) onBack();
    else if (input === "l" && !key.ctrl && !key.meta) onLock();
    else if (key.upArrow) setSelected((index) => Math.max(0, index - 1));
    else if (key.downArrow) setSelected((index) => Math.min(issues.length - 1, index + 1));
    else if (key.return && issues[selected]) onEdit(issues[selected].id);
  });

  return (
    <Frame
      title="Health check"
      footer={footer}
      status={issues.length > 0 ? listStatus(selected, issues.length, start, end) : undefined}
    >
      {issues.length === 0 ? (
        <Text dimColor>No reused, weak or old passwords, or expired API keys.</Text>
      ) : (
        <Box flexDirection="column">
          <Box marginBottom={1}>
            <Text dimColor>
              Old means unchanged for over {MAX_PASSWORD_AGE_DAYS} days. Checked on this device
              only.
            </Text>
          </Box>
          {issues.slice(start, end).map((issue, offset) => {
            const active = start + offset === selected;
            return (
              <Clickable key={issue.id} onClick={() => onEdit(issue.id)}>
                <Text wrap="truncate-end">
                  <Text color={theme.accent} inverse={active}>
                    {active ? "› " : "  "}
                    {issue.name}
                  </Text>
                  <Text color={theme.danger}> {reasons(issue)}</Text>
                </Text>
              </Clickable>
            );
          })}
        </Box>
      )}
    </Frame>
  );
}
