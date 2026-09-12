import { Box, Text, useStdout } from "ink";
import type { ReactNode } from "react";
import { theme } from "./theme.js";

export function Frame({
  children,
  footer,
  title,
  status,
}: {
  children: ReactNode;
  footer: string;
  title?: string;
  status?: string;
}) {
  const { stdout } = useStdout();
  const ruleWidth = Math.max(20, Math.min(stdout?.columns ?? 40, 80));

  return (
    <Box flexDirection="column" width="100%" height="100%" paddingX={1} paddingY={0}>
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
      <Text dimColor>{"─".repeat(ruleWidth)}</Text>
      <Text dimColor>{footer}</Text>
    </Box>
  );
}
