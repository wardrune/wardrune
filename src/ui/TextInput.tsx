import { type ReactNode, useEffect, useRef, useState } from "react";
import { Box, type DOMElement, measureElement, Text, useInput } from "ink";
import { useMouse } from "./mouse.js";
import { theme } from "./theme.js";

export type Row = { start: number; text: string; continues: boolean };

const isHigh = (code: number) => code >= 0xd800 && code <= 0xdbff;
const isLow = (code: number) => code >= 0xdc00 && code <= 0xdfff;

/** Snap an index off the middle of a surrogate pair so edits never split an emoji. */
export function snap(value: string, index: number): number {
  const at = Math.min(Math.max(0, index), value.length);
  if (
    at > 0 &&
    at < value.length &&
    isLow(value.charCodeAt(at)) &&
    isHigh(value.charCodeAt(at - 1))
  ) {
    return at - 1;
  }
  return at;
}

/** Index of the code point before `index`. */
export function prevIndex(value: string, index: number): number {
  return index <= 0 ? 0 : snap(value, index - 1);
}

/** Index of the code point after `index`. */
export function nextIndex(value: string, index: number): number {
  if (index >= value.length) {
    return value.length;
  }
  return index + (isHigh(value.charCodeAt(index)) && isLow(value.charCodeAt(index + 1)) ? 2 : 1);
}

/** Code-unit length of the first `count` code points of `text`. */
function unitsFor(text: string, count: number): number {
  let units = 0;
  for (const char of Array.from(text).slice(0, Math.max(0, count))) {
    units += char.length;
  }
  return units;
}

const pointCount = (text: string) => Array.from(text).length;

/**
 * Hard-wrap `value` into display rows of at most `width` code points, keeping each row's offset
 * into `value`. `continues` marks rows that soft-wrap into the next one (no newline between).
 */
export function wrapRows(value: string, width: number): Row[] {
  const size = Math.max(1, width);
  const rows: Row[] = [];
  let offset = 0;
  for (const line of value.split("\n")) {
    const chars = Array.from(line);
    if (chars.length === 0) {
      rows.push({ start: offset, text: "", continues: false });
    }
    let start = offset;
    for (let i = 0; i < chars.length; i += size) {
      const text = chars.slice(i, i + size).join("");
      rows.push({ start, text, continues: i + size < chars.length });
      start += text.length;
    }
    offset += line.length + 1;
  }
  return rows;
}

/** Last cursor offset within a row: a soft-wrapped row's end is the next row's start. */
function rowLimit(row: Row): number {
  return row.continues ? pointCount(row.text) - 1 : pointCount(row.text);
}

/** Map display row `row`, column `col` (in code points) to an index into the value. */
export function indexAt(rows: Row[], row: number, col: number): number {
  const target = rows[Math.min(Math.max(0, row), rows.length - 1)];
  return target.start + unitsFor(target.text, Math.min(Math.max(0, col), rowLimit(target)));
}

/** The display row holding `cursor`. */
export function rowOf(rows: Row[], cursor: number): number {
  let found = 0;
  rows.forEach((row, index) => {
    if (row.start <= cursor) {
      found = index;
    }
  });
  return found;
}

function lineBounds(value: string, cursor: number): { start: number; end: number } {
  // lastIndexOf treats a negative fromIndex as 0, which would find a leading newline.
  const start = cursor <= 0 ? 0 : value.lastIndexOf("\n", cursor - 1) + 1;
  const newline = value.indexOf("\n", cursor);
  return { start, end: newline === -1 ? value.length : newline };
}

/**
 * Move the cursor to the same column on the previous (-1) or next (1) display row, or null at
 * the first/last row.
 */
export function verticalMove(
  value: string,
  cursor: number,
  direction: 1 | -1,
  width = Number.MAX_SAFE_INTEGER,
): number | null {
  const rows = wrapRows(value, width);
  const row = rowOf(rows, cursor);
  const target = row + direction;
  if (target < 0 || target >= rows.length) {
    return null;
  }
  return indexAt(rows, target, pointCount(value.slice(rows[row].start, cursor)));
}

const maskText = (text: string) => "•".repeat(pointCount(text));

function Cursor({ char }: { char?: string }) {
  if (!char || char === "\n") {
    return <Text color={theme.accent}>█</Text>;
  }
  return <Text inverse>{char}</Text>;
}

export function TextInput({
  value,
  onChange,
  onSubmit,
  mask = false,
  multiline = false,
  focus,
  onExitUp,
  onExitDown,
  onFocusRequest,
}: {
  value: string;
  onChange: (value: string) => void;
  onSubmit?: () => void;
  mask?: boolean;
  multiline?: boolean;
  focus: boolean;
  /** Multiline: ↑ on the first line. */
  onExitUp?: () => void;
  /** Multiline: ↓ on the last line. */
  onExitDown?: () => void;
  /** Multiline: a click landed on this field while it was unfocused. */
  onFocusRequest?: () => void;
}) {
  // Refs hold the latest value/cursor so several keys in one stdin chunk see each other's edits.
  const latest = useRef(value);
  const cursorRef = useRef(value.length);
  const [, setTick] = useState(0);
  if (value !== latest.current) {
    // Changed from outside (generate, reset, filter typed from the list): jump to the end.
    latest.current = value;
    cursorRef.current = value.length;
  }
  const cursor = snap(value, cursorRef.current);

  const setCursor = (next: number) => {
    cursorRef.current = snap(latest.current, next);
    setTick((tick) => tick + 1);
  };

  const edit = (next: string, nextCursor: number) => {
    latest.current = next;
    cursorRef.current = nextCursor;
    onChange(next);
    setTick((tick) => tick + 1);
  };

  const insert = (text: string) => {
    const current = latest.current;
    const at = Math.min(cursorRef.current, current.length);
    edit(current.slice(0, at) + text + current.slice(at), at + text.length);
  };

  const ref = useRef<DOMElement>(null);
  const [width, setWidth] = useState(0);
  // Leave one column free so the end-of-line cursor never forces a terminal wrap.
  const wrapWidth = width > 1 ? width - 1 : Number.MAX_SAFE_INTEGER;

  useInput(
    (input, key) => {
      const current = latest.current;
      const at = Math.min(cursorRef.current, current.length);
      // Mouse stdin PassThrough sometimes delivers Enter as raw \r/\n
      // without key.return — treat those as Enter too.
      if (key.return || input === "\r" || input === "\n") {
        if (multiline) {
          insert("\n");
          return;
        }
        onSubmit?.();
        return;
      }
      if (key.backspace) {
        if (at > 0) {
          const from = prevIndex(current, at);
          edit(current.slice(0, from) + current.slice(at), from);
        }
        return;
      }
      if (key.delete) {
        if (at < current.length) {
          edit(current.slice(0, at) + current.slice(nextIndex(current, at)), at);
        }
        return;
      }
      if (key.leftArrow) {
        setCursor(prevIndex(current, at));
        return;
      }
      if (key.rightArrow) {
        setCursor(nextIndex(current, at));
        return;
      }
      if (key.home) {
        setCursor(multiline ? lineBounds(current, at).start : 0);
        return;
      }
      if (key.end) {
        setCursor(multiline ? lineBounds(current, at).end : current.length);
        return;
      }
      if (key.upArrow || key.downArrow) {
        if (!multiline) {
          return;
        }
        const direction = key.upArrow ? -1 : 1;
        const next = verticalMove(current, at, direction, wrapWidth);
        if (next === null) {
          (direction === -1 ? onExitUp : onExitDown)?.();
          return;
        }
        setCursor(next);
        return;
      }
      if (key.tab || key.escape || key.ctrl || key.meta) {
        return;
      }
      if (input.startsWith("[<")) {
        return;
      }
      if (input) {
        insert(input);
      }
    },
    { isActive: focus },
  );

  useEffect(() => {
    if (!multiline || !ref.current) {
      return;
    }
    const measured = measureElement(ref.current).width;
    if (measured > 0 && measured !== width) {
      setWidth(measured);
    }
  });

  useMouse((event) => {
    if (!event.press || event.button !== "left" || !ref.current) {
      return;
    }
    const metrics = measureElement(ref.current);
    if (
      event.x < metrics.x ||
      event.x >= metrics.x + metrics.width ||
      event.y < metrics.y ||
      event.y >= metrics.y + metrics.height
    ) {
      return;
    }
    if (!focus) {
      onFocusRequest?.();
    }
    setCursor(
      indexAt(wrapRows(latest.current, wrapWidth), event.y - metrics.y, event.x - metrics.x),
    );
  }, multiline);

  const cursorEnd = nextIndex(value, cursor);
  const cursorChar = value.slice(cursor, cursorEnd);
  const show = (text: string) => (mask ? maskText(text) : text);

  if (!multiline) {
    return (
      <Text>
        {show(value.slice(0, cursor))}
        {focus ? <Cursor char={show(cursorChar)} /> : show(cursorChar)}
        {show(value.slice(cursorEnd))}
      </Text>
    );
  }

  const rows = wrapRows(value, wrapWidth);
  const cursorRow = rowOf(rows, cursor);

  return (
    <Box ref={ref} flexDirection="column" flexGrow={1}>
      {rows.map((row, index) => {
        if (!focus || index !== cursorRow) {
          return <Text key={row.start}>{show(row.text) || " "}</Text>;
        }
        const col = cursor - row.start;
        const after = nextIndex(row.text, col);
        return (
          <Text key={row.start}>
            {show(row.text.slice(0, col))}
            <Cursor char={show(row.text.slice(col, after))} />
            {show(row.text.slice(after))}
          </Text>
        );
      })}
    </Box>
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
      <Box width={12} flexShrink={0}>
        <Text color={active ? theme.accent : theme.label}>{label}</Text>
      </Box>
      <Box flexGrow={1}>{children}</Box>
    </Box>
  );
}
