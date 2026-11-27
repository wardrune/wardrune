import { EventEmitter } from "node:events";
import { render } from "ink";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { VaultEntry } from "../types.js";
import { EntryDetail } from "./EntryDetail.js";

vi.mock("../opener.js", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));

const DOWN = "\u001b[B";
const UP = "\u001b[A";

/** TTY-like stdout with a fixed window so the link list has to scroll. */
class FakeStdout extends EventEmitter {
  isTTY = true;
  frames: string[] = [];
  constructor(
    public columns: number,
    public rows: number,
  ) {
    super();
  }
  write = (chunk: string) => {
    this.frames.push(chunk);
    return true;
  };
}

class FakeStdin extends EventEmitter {
  isTTY = true;
  data: string | null = null;
  write = (data: string) => {
    this.data = data;
    this.emit("readable");
    this.emit("data", data);
  };
  read = () => {
    const { data } = this;
    this.data = null;
    return data;
  };
  setEncoding() {}
  setRawMode() {}
  resume() {}
  pause() {}
  ref() {}
  unref() {}
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 25));
let unmount: (() => void) | undefined;
afterEach(() => {
  unmount?.();
  unmount = undefined;
});

const links = Array.from({ length: 40 }, (_, i) => `user${i + 1}`);
const bookmark: VaultEntry = {
  id: "k",
  createdAt: "2026-01-03T00:00:00.000Z",
  type: "bookmark",
  name: "many follows",
  site: "tiktok",
  links,
};

function mount(columns: number, rows: number) {
  const stdout = new FakeStdout(columns, rows);
  const stdin = new FakeStdin();
  const app = render(
    <EntryDetail
      entry={bookmark}
      onBack={vi.fn()}
      onEdit={vi.fn()}
      onDelete={vi.fn()}
      onTogglePin={vi.fn()}
      onLock={vi.fn()}
    />,
    {
      stdout: stdout as unknown as NodeJS.WriteStream,
      stdin: stdin as unknown as NodeJS.ReadStream,
      debug: true,
      patchConsole: false,
    },
  );
  unmount = app.unmount;
  const frame = () => stdout.frames.at(-1) ?? "";
  return { stdin, frame };
}

async function press(stdin: FakeStdin, key: string, times = 1) {
  for (let i = 0; i < times; i++) {
    stdin.write(key);
    await tick();
  }
}

describe("EntryDetail bookmark links", () => {
  it("scrolls the link list to keep the selection on screen", async () => {
    const { stdin, frame } = mount(100, 20);
    await tick();
    expect(frame()).toContain("@user1");
    expect(frame()).not.toContain("@user40");
    expect(frame()).toContain("↓");

    await press(stdin, DOWN, 39);
    const lines = frame().split("\n");
    expect(lines).toHaveLength(20);
    expect(frame()).toContain("▸ user40");
    expect(frame()).toContain("of 40");
    expect(lines.at(-1)).toContain("Enter open");
    // Actions stay visible below the list.
    expect(frame()).toContain("[ Open ]");
  });

  it("wraps from the first link to the last and shows it", async () => {
    const { stdin, frame } = mount(100, 20);
    await tick();
    await press(stdin, UP);
    expect(frame()).toContain("▸ user40");
    expect(frame()).not.toContain("user1 ");
  });
});
