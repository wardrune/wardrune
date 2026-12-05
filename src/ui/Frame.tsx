import { Box, Text } from "ink";
import type { ReactNode } from "react";
import { theme } from "./theme.js";
import { useTerminalSize } from "./useTerminalSize.js";

export function Frame({
  children,
  footer,
  title,
  status,
  popup,
}: {
  children: ReactNode;
  footer: string;
  title?: string;
  status?: string;
  popup?: string;
}) {
  const { columns, rows } = useTerminalSize();
  // Ink sizes only the root's width, so fill the terminal with explicit dimensions.
  const ruleWidth = columns ? Math.max(1, columns - 2) : 40;

  return (
    <Box
      flexDirection="column"
      width={columns ?? "100%"}
      height={rows}
      overflow="hidden"
      paddingX={1}
      paddingY={0}
    >
      <Text color={theme.accent} bold>
        ᛉ Wardrune
      </Text>
      <Box justifyContent="space-between" width="100%">
        <Text dimColor>sealed local vault</Text>
        {status ? <Text dimColor>{status}</Text> : null}
      </Box>
      {title ? (
        <Box marginTop={1}>
          <Text bold>{title}</Text>
        </Box>
      ) : null}
      <Box flexGrow={1} flexDirection="column" marginTop={1} overflow="hidden">
        {children}
      </Box>
      {popup ? <Text color={theme.success}>[ {popup} ]</Text> : null}
      <Text dimColor>{"─".repeat(ruleWidth)}</Text>
      <Text dimColor>{footer}</Text>
    </Box>
  );
}
