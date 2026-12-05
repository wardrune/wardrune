import { useState } from "react";
import { render } from "ink-testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  indexAt,
  nextIndex,
  prevIndex,
  scrollTop,
  snap,
  TextInput,
  verticalMove,
  wrapRows,
} from "./TextInput.js";

const LEFT = "\u001b[D";
const RIGHT = "\u001b[C";
const UP = "\u001b[A";
const DOWN = "\u001b[B";
const BACKSPACE = "\u007f";
const ENTER = "\r";

const tick = () => new Promise((resolve) => setTimeout(resolve, 25));

async function type(stdin: { write: (data: string) => void }, ...keys: string[]) {
  for (const key of keys) {
    stdin.write(key);
    await tick();
  }
}

function Harness({
  initial = "",
  multiline = false,
  onValue,
  onExitUp,
  onExitDown,
}: {
  initial?: string;
  multiline?: boolean;
  onValue: (value: string) => void;
  onExitUp?: () => void;
  onExitDown?: () => void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <TextInput
      value={value}
      onChange={(next) => {
        setValue(next);
        onValue(next);
      }}
      multiline={multiline}
      focus
      onExitUp={onExitUp}
      onExitDown={onExitDown}
    />
  );
}

describe("TextInput", () => {
  let cleanup: (() => void) | undefined;

  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
  });

  it("inserts and deletes at the cursor", async () => {
    const onValue = vi.fn();
    const { stdin, unmount } = render(<Harness onValue={onValue} />);
    cleanup = unmount;
    await tick();

    await type(stdin, "a", "b", "c", LEFT, LEFT, "X");
    expect(onValue).toHaveBeenLastCalledWith("aXbc");
    await type(stdin, RIGHT, BACKSPACE);
    expect(onValue).toHaveBeenLastCalledWith("aXc");
  });

  it("moves between lines keeping the column and exits at the edges", async () => {
    const onValue = vi.fn();
    const onExitUp = vi.fn();
    const onExitDown = vi.fn();
    const { stdin, unmount } = render(
      <Harness
        initial={"line1\nline2"}
        multiline
        onValue={onValue}
        onExitUp={onExitUp}
        onExitDown={onExitDown}
      />,
    );
    cleanup = unmount;
    await tick();

    await type(stdin, LEFT, UP, "!");
    expect(onValue).toHaveBeenLastCalledWith("line!1\nline2");
    await type(stdin, UP);
    expect(onExitUp).toHaveBeenCalledTimes(1);
    await type(stdin, DOWN, DOWN);
    expect(onExitDown).toHaveBeenCalledTimes(1);
    await type(stdin, ENTER);
    expect(onValue).toHaveBeenLastCalledWith("line!1\nline2\n");
  });

  it("keeps the goal column when ↑/↓ pass a shorter line", async () => {
    const onValue = vi.fn();
    const { stdin, unmount } = render(
      <Harness initial={"abcdef\nxy\nghijkl"} multiline onValue={onValue} />,
    );
    cleanup = unmount;
    await tick();

    // End of "ghijkl" (column 6) → "xy" clamps to column 2 → back to column 6, not 2.
    await type(stdin, UP, DOWN, "!");
    expect(onValue).toHaveBeenLastCalledWith("abcdef\nxy\nghijkl!");
    // Moving sideways resets the goal column.
    await type(stdin, LEFT, LEFT, UP, UP, "?");
    expect(onValue).toHaveBeenLastCalledWith("abcde?f\nxy\nghijkl!");
  });

  it("deletes a whole emoji with one backspace", async () => {
    const onValue = vi.fn();
    const { stdin, unmount } = render(<Harness initial="a😀b" onValue={onValue} />);
    cleanup = unmount;
    await tick();
    await type(stdin, LEFT, BACKSPACE);
    expect(onValue).toHaveBeenLastCalledWith("ab");
  });

  it("puts the cursor at the end when the value changes from outside", async () => {
    const onChange = vi.fn();
    const { stdin, rerender, unmount } = render(
      <TextInput value="abc" onChange={onChange} focus />,
    );
    cleanup = unmount;
    await tick();
    await type(stdin, LEFT, LEFT);
    rerender(<TextInput value="xy" onChange={onChange} focus />);
    await tick();
    await type(stdin, "z");
    expect(onChange).toHaveBeenLastCalledWith("xyz");
  });
});

describe("cursor helpers", () => {
  it("wraps rows and maps clicks to indexes", () => {
    const rows = wrapRows("abcdef\n\nxy", 4);
    expect(rows).toEqual([
      { start: 0, text: "abcd", continues: true },
      { start: 4, text: "ef", continues: false },
      { start: 7, text: "", continues: false },
      { start: 8, text: "xy", continues: false },
    ]);
    expect(indexAt(rows, 1, 1)).toBe(5);
    expect(indexAt(rows, 1, 9)).toBe(6);
    expect(indexAt(rows, 2, 3)).toBe(7);
    expect(indexAt(rows, 9, 0)).toBe(8);
    // Clicking past a soft-wrapped row stays on that row, before the next row's start.
    expect(indexAt(rows, 0, 9)).toBe(3);
  });

  it("wraps and indexes by code point, never splitting an emoji", () => {
    const rows = wrapRows("a😀bc", 2);
    expect(rows.map((row) => row.text)).toEqual(["a😀", "bc"]);
    expect(rows[1].start).toBe(3);
    expect(indexAt(rows, 0, 1)).toBe(1);
    expect(snap("a😀b", 2)).toBe(1);
    expect(prevIndex("a😀b", 3)).toBe(1);
    expect(nextIndex("a😀b", 1)).toBe(3);
  });

  it("moves by display row within a wrapped line", () => {
    // "abcdefgh" at width 4 → "abcd" / "efgh"
    expect(verticalMove("abcdefgh", 6, -1, 4)).toBe(2);
    expect(verticalMove("abcdefgh", 2, 1, 4)).toBe(6);
    expect(verticalMove("abcdefgh", 2, -1, 4)).toBeNull();
  });

  it("handles a leading blank line", () => {
    expect(verticalMove("\nabc", 0, -1)).toBeNull();
    expect(verticalMove("\nabc", 0, 1)).toBe(1);
    expect(verticalMove("\nabc", 3, -1)).toBe(0);
  });

  it("clamps vertical moves to shorter lines", () => {
    expect(verticalMove("abcdef\nxy", 5, 1)).toBe(9);
    expect(verticalMove("abcdef\nxy", 8, -1)).toBe(1);
    expect(verticalMove("abc", 1, -1)).toBeNull();
    expect(verticalMove("abc", 1, 1)).toBeNull();
  });

  it("scrolls only as far as needed to show the cursor row", () => {
    // Already in view: keep the scroll position.
    expect(scrollTop(5, 7, 40, 10)).toBe(5);
    // Below the view: the cursor becomes the last visible row.
    expect(scrollTop(5, 15, 40, 10)).toBe(6);
    // Above the view: the cursor becomes the first visible row.
    expect(scrollTop(5, 2, 40, 10)).toBe(2);
    // Never scroll past the end, or at all when everything fits.
    expect(scrollTop(38, 39, 40, 10)).toBe(30);
    expect(scrollTop(3, 1, 4, 10)).toBe(0);
  });
});
