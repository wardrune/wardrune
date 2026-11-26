import { render } from "ink-testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { VaultEntry } from "../types.js";
import { Home } from "./Home.js";

const ENTER = "\r";
const ESC = "\u001b";

const tick = () => new Promise((resolve) => setTimeout(resolve, 25));

const entries: VaultEntry[] = [
  {
    id: "a",
    createdAt: "2026-01-01T00:00:00.000Z",
    type: "password",
    name: "github",
    username: "octo",
    password: "hunter2",
    url: "https://github.com",
  },
  {
    id: "b",
    createdAt: "2026-01-02T00:00:00.000Z",
    type: "note",
    name: "recovery codes",
    body: "1234 5678",
  },
];

function renderHome(overrides: Partial<Parameters<typeof Home>[0]> = {}) {
  const props = {
    entries,
    onAdd: vi.fn(),
    onBackup: vi.fn(),
    onRestore: vi.fn(),
    onChangeMaster: vi.fn(),
    onLock: vi.fn(),
    onUpdate: vi.fn(),
    onDelete: vi.fn(() => Promise.resolve()),
    onTogglePin: vi.fn(() => Promise.resolve()),
    ...overrides,
  };
  const view = render(<Home {...props} />);
  return { ...view, props, frame: () => view.lastFrame() ?? "" };
}

async function type(stdin: { write: (data: string) => void }, ...keys: string[]) {
  for (const key of keys) {
    stdin.write(key);
    await tick();
  }
}

describe("Home", () => {
  let cleanup: (() => void) | undefined;

  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
  });

  it("filters the list as you type", async () => {
    const { stdin, frame, unmount } = renderHome();
    cleanup = unmount;
    await tick();
    expect(frame()).toContain("github");
    expect(frame()).toContain("recovery codes");

    await type(stdin, "r", "e", "c");
    expect(frame()).toContain("recovery codes");
    expect(frame()).not.toContain("github");

    await type(stdin, ESC);
    expect(frame()).toContain("github");
  });

  it("opens detail masked, reveals with r, and goes back with Esc", async () => {
    const { stdin, frame, unmount } = renderHome();
    cleanup = unmount;
    await tick();

    await type(stdin, ENTER);
    expect(frame()).toContain("octo");
    expect(frame()).not.toContain("hunter2");
    expect(frame()).toContain("•••••••");

    await type(stdin, "r");
    expect(frame()).toContain("hunter2");

    await type(stdin, ESC);
    expect(frame()).toContain("Entries");
    expect(frame()).not.toContain("hunter2");

    // Reveal does not stick when the entry is reopened.
    await type(stdin, ENTER);
    expect(frame()).not.toContain("hunter2");
  });

  it("deletes after d then y and returns to the list", async () => {
    const { stdin, frame, props, unmount } = renderHome();
    cleanup = unmount;
    await tick();

    await type(stdin, ENTER, "d");
    expect(frame()).toContain("Delete this entry?");

    await type(stdin, "y");
    expect(props.onDelete).toHaveBeenCalledWith("a");
    expect(frame()).toContain("Entries");
  });

  it("cancels delete with n back to the detail", async () => {
    const { stdin, frame, props, unmount } = renderHome();
    cleanup = unmount;
    await tick();

    await type(stdin, ENTER, "d", "n");
    expect(props.onDelete).not.toHaveBeenCalled();
    expect(frame()).toContain("octo");
  });

  it("shows a pin failure instead of dropping it", async () => {
    const { stdin, frame, props, unmount } = renderHome({
      onTogglePin: vi.fn(() => Promise.reject(new Error("disk full"))),
    });
    cleanup = unmount;
    await tick();

    await type(stdin, "p");
    expect(props.onTogglePin).toHaveBeenCalledWith("a");
    expect(frame()).toContain("disk full");
  });

  it("routes l to lock", async () => {
    const { stdin, props, unmount } = renderHome();
    cleanup = unmount;
    await tick();

    await type(stdin, "l");
    expect(props.onLock).toHaveBeenCalledTimes(1);
  });

  it("keeps every character when keys arrive before a re-render", async () => {
    const { stdin, frame, unmount } = renderHome();
    cleanup = unmount;
    await tick();

    // Not shortcuts, so all three go to the filter.
    stdin.write("g");
    stdin.write("i");
    stdin.write("t");
    await tick();
    expect(frame()).toContain("git█");
    expect(frame()).toContain("github");
    expect(frame()).not.toContain("recovery codes");
  });
});
