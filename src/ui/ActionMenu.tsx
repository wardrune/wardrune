import { Box, Text } from "ink";
import { useInput } from "./useInput.js";
import { useRef, useState } from "react";
import { Frame } from "./Frame.js";
import { fitRows, visibleWindow, wrappedLines } from "./list.js";
import { Clickable } from "./mouse.js";
import { theme } from "./theme.js";
import { useTerminalSize } from "./useTerminalSize.js";

/** `disabled` says why the item is off (e.g. "macOS only"); it shows dimmed and does nothing. */
export type MenuItem = { label: string; run: () => void; key?: string; disabled?: string };

export function ActionMenu({
  title,
  items,
  onClose,
  onLock,
}: {
  title: string;
  items: MenuItem[];
  onClose: () => void;
  onLock: () => void;
}) {
  const [selected, setSelected] = useState(0);
  // Ink may deliver several events before React renders or unmounts the menu.
  const selection = useRef(0);
  const closed = useRef(false);
  const { rows, columns } = useTerminalSize();
  const footer = "↑↓ move  Enter choose  Esc close";
  const available = fitRows(rows, 4 + wrappedLines(footer, columns && columns - 2));
  const bordered = available === undefined || available >= 3;
  const size = available === undefined ? items.length : available - (bordered ? 2 : 0);
  const { start, end } = visibleWindow(items.length, selected, size);
  const move = (step: number) => {
    selection.current = Math.max(0, Math.min(items.length - 1, selection.current + step));
    setSelected(selection.current);
  };
  const finish = (action: () => void) => {
    if (closed.current) return;
    closed.current = true;
    action();
  };
  const choose = (item: MenuItem) => {
    if (item.disabled) return;
    finish(() => {
      onClose();
      item.run();
    });
  };

  useInput((input, key) => {
    if (closed.current) return;
    if (key.escape) finish(onClose);
    else if (input === "l" && !key.ctrl && !key.meta) finish(onLock);
    else if (key.upArrow) move(-1);
    else if (key.downArrow) move(1);
    else if (key.return || input === "\r" || input === "\n") choose(items[selection.current]);
  });

  return (
    <Frame title={title} footer={footer} status={`${selected + 1}/${items.length}`}>
      <Box flexDirection="column" maxWidth={40} borderStyle={bordered ? "round" : undefined}>
        {items.slice(start, end).map((item, index) => (
          <Clickable key={item.key ?? item.label} onClick={() => choose(item)}>
            <Text
              color={item.disabled ? undefined : theme.accent}
              dimColor={Boolean(item.disabled)}
              inverse={start + index === selected}
              wrap="truncate-end"
            >
              {start + index === selected ? "› " : "  "}
              {item.disabled ? `${item.label} — ${item.disabled}` : item.label}
            </Text>
          </Clickable>
        ))}
      </Box>
    </Frame>
  );
}
