import { Box, Text } from "ink";
import type { ReactNode } from "react";

export function Frame({
  children,
  footer,
}: {
  children: ReactNode;
  footer: string;
}) {
  return (
    <Box flexDirection="column" width="100%" height="100%" paddingX={1} paddingY={0}>
      <Box>
        <Text color="yellow" bold>
          ᛉ Wardrune
        </Text>
      </Box>
      <Text dimColor>sealed local vault</Text>
      <Box flexGrow={1} flexDirection="column" marginTop={1} overflow="hidden">
        {children}
      </Box>
      <Text dimColor>{footer}</Text>
    </Box>
  );
}
