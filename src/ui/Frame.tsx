import { Box, Text } from "ink";
import { type ReactNode, useEffect, useState } from "react";
import { theme } from "./theme.js";
import { useTerminalSize } from "./useTerminalSize.js";

const WORDMARK = [
  "╦ ╦╔═╗╦═╗╔╦╗╦═╗╦ ╦╔╗╔╔═╗",
  "║║║╠═╣╠╦╝ ║║╠╦╝║ ║║║║║╣ ",
  "╚╩╝╩ ╩╩╚══╩╝╩╚═╚═╝╝╚╝╚═╝",
];
const RUNE = ["╲│╱", " │ ", " │ "];

/** Card needs room for the logo plus a short form; smaller terminals get the plain layout. */
const CARD_MIN_COLUMNS = 50;
const CARD_MIN_ROWS = 24;
const CARD_WIDTH = 44;

/** "Enter unlock  Esc back": first word of each double-space group is the key. */
function Footer({ text }: { text: string }) {
  const parts = text.split(/ {2,}/);
  return (
    <Text>
      {parts.map((part, index) => {
        const space = part.indexOf(" ");
        const key = space < 0 ? part : part.slice(0, space);
        const label = space < 0 ? "" : part.slice(space);
        return (
          <Text key={part + String(index)}>
            {index > 0 ? "  " : ""}
            <Text color={theme.accent} bold>
              {key}
            </Text>
            <Text dimColor>{label}</Text>
          </Text>
        );
      })}
    </Text>
  );
}

function Logo() {
  return (
    <Box flexDirection="column">
      <Box gap={2}>
        <Text color={theme.accent}>{RUNE.join("\n")}</Text>
        <Text color={theme.accent} bold>
          {WORDMARK.join("\n")}
        </Text>
      </Box>
      <Box marginLeft={5}>
        <Text dimColor>sealed local vault</Text>
      </Box>
    </Box>
  );
}

const SPINNER = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏";

/** Dim busy line with a small spinner. */
export function Busy({ label }: { label: string }) {
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setFrame((current) => (current + 1) % SPINNER.length), 80);
    return () => clearInterval(timer);
  }, []);
  return (
    <Text dimColor>
      <Text color={theme.accent}>{SPINNER[frame]}</Text> {label}
    </Text>
  );
}

export function Frame({
  children,
  footer,
  title,
  status,
  popup,
  centered = false,
}: {
  children: ReactNode;
  footer: string;
  title?: string;
  status?: string;
  popup?: string;
  /** Auth screens: logo card in the middle of the terminal when it fits. */
  centered?: boolean;
}) {
  const { columns, rows } = useTerminalSize();
  // Ink sizes only the root's width, so fill the terminal with explicit dimensions.
  const ruleWidth = columns ? Math.max(1, columns - 2) : 40;
  const card = centered && (columns ?? 0) >= CARD_MIN_COLUMNS && (rows ?? 0) >= CARD_MIN_ROWS;
  const toast = popup ? <Text color={theme.success}>✓ {popup}</Text> : null;

  return (
    <Box
      flexDirection="column"
      width={columns ?? "100%"}
      height={rows}
      overflow="hidden"
      paddingX={1}
      paddingY={0}
    >
      {card ? (
        <Box flexGrow={1} flexDirection="column" justifyContent="center" alignItems="center">
          <Box
            flexDirection="column"
            borderStyle="round"
            borderColor={theme.label}
            paddingX={3}
            paddingY={1}
            width={Math.min(CARD_WIDTH, ruleWidth)}
          >
            <Logo />
            {title ? (
              <Box marginTop={1}>
                <Text bold>{title}</Text>
              </Box>
            ) : null}
            <Box flexDirection="column" marginTop={1}>
              {children}
            </Box>
          </Box>
          {toast}
        </Box>
      ) : (
        <>
          <Box justifyContent="space-between" width="100%">
            <Text wrap="truncate-end">
              <Text color={theme.accent} bold>
                {theme.mark} WARDRUNE
              </Text>
              {title ? (
                <>
                  <Text dimColor>{"  ›  "}</Text>
                  <Text bold>{title}</Text>
                </>
              ) : null}
            </Text>
            {status ? <Text dimColor>{status}</Text> : null}
          </Box>
          <Text dimColor color={theme.ruleColor}>
            {theme.rule.repeat(ruleWidth)}
          </Text>
          <Box flexGrow={1} flexDirection="column" marginTop={1} overflow="hidden">
            {children}
          </Box>
          {toast}
        </>
      )}
      <Text dimColor color={theme.ruleColor}>
        {theme.rule.repeat(ruleWidth)}
      </Text>
      <Footer text={footer} />
    </Box>
  );
}
