import { render } from "ink-testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { VaultEntry } from "../types.js";
import { Home } from "./Home.js";

const opener = vi.hoisted(() => ({ openUrl: vi.fn((_url: string) => Promise.resolve()) }));
vi.mock("../opener.js", () => opener);

const ENTER = "\r";
const ESC = "\u001b";
const DOWN = "\u001b[B";
const CTRL_S = "\u0013";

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
    onExport: vi.fn(),
    onImport: vi.fn(),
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

    await type(stdin, "/", "r", "e", "c");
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

  it("submits delete once when two confirmation keys arrive together", async () => {
    let finishDeletion!: () => void;
    const deletion = new Promise<void>((resolve) => {
      finishDeletion = resolve;
    });
    const { stdin, frame, props, unmount } = renderHome({
      onDelete: vi.fn(() => deletion),
    });
    cleanup = unmount;
    await tick();
    await type(stdin, ENTER, "d");

    stdin.write("y");
    stdin.write("y");
    await tick();
    expect(props.onDelete).toHaveBeenCalledExactlyOnceWith("a");
    expect(frame()).toContain("Writing vault");

    finishDeletion();
    await vi.waitFor(() => expect(frame()).toContain("Entries"));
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

  it("keeps a newer selection when a pin save changes the list order", async () => {
    let finishPin!: () => void;
    const pin = new Promise<void>((resolve) => {
      finishPin = resolve;
    });
    const { stdin, frame, props, rerender, unmount } = renderHome({
      onTogglePin: vi.fn(() => pin),
    });
    cleanup = unmount;
    await tick();
    await type(stdin, DOWN, "p", "\u001b[A");
    expect(props.onTogglePin).toHaveBeenCalledExactlyOnceWith("b");
    expect(frame()).toContain("› pass github");

    rerender(<Home {...props} entries={[entries[0], { ...entries[1], pinned: true }]} />);
    finishPin();
    await vi.waitFor(() => expect(frame()).toContain("*   note recovery codes"));
    expect(frame()).toContain("› pass github");
  });

  it("routes e to export and l to lock", async () => {
    const { stdin, props, frame, unmount } = renderHome();
    cleanup = unmount;
    await tick();

    await type(stdin, "e");
    expect(props.onExport).toHaveBeenCalledTimes(1);
    expect(frame()).toContain("github");
    expect(frame()).not.toContain("e█");

    await type(stdin, "i");
    expect(props.onImport).toHaveBeenCalledTimes(1);

    await type(stdin, "l");
    expect(props.onLock).toHaveBeenCalledTimes(1);
  });

  it("keeps every character when keys arrive before a re-render", async () => {
    const { stdin, frame, unmount } = renderHome();
    cleanup = unmount;
    await tick();

    await type(stdin, "/");
    // All three go to the active filter, including the import shortcut.
    stdin.write("g");
    stdin.write("i");
    stdin.write("t");
    await tick();
    expect(frame()).toContain("git█");
    expect(frame()).toContain("github");
    expect(frame()).not.toContain("recovery codes");
  });

  it("lists bookmark links and opens the selected one with Enter", async () => {
    opener.openUrl.mockClear();
    const { stdin, frame, unmount } = renderHome({
      entries: [
        {
          id: "k",
          createdAt: "2026-01-03T00:00:00.000Z",
          type: "bookmark",
          name: "tiktok follows",
          site: "tiktok",
          links: ["@first", "second", "https://example.com/x"],
        },
      ],
    });
    cleanup = unmount;
    await tick();

    await type(stdin, ENTER);
    expect(frame()).toContain("TikTok");
    expect(frame()).toContain("https://www.tiktok.com/@first");
    expect(frame()).toContain("https://www.tiktok.com/@second");
    expect(frame()).not.toContain("•••");

    await type(stdin, DOWN, ENTER);
    expect(opener.openUrl).toHaveBeenCalledWith("https://www.tiktok.com/@second");
    expect(frame()).toContain("opened in browser");
  });

  it("converts a note into bookmarks in place with b", async () => {
    const { stdin, frame, props, unmount } = renderHome({
      entries: [
        {
          id: "n",
          createdAt: "2026-01-02T00:00:00.000Z",
          type: "note",
          name: "TikTok",
          body: "@a\n\nb\n",
          tags: ["work"],
        },
      ],
    });
    cleanup = unmount;
    await tick();

    await type(stdin, ENTER, "b");
    expect(frame()).toContain("Convert to bookmarks");
    expect(frame()).toContain("work");

    await type(stdin, CTRL_S);
    expect(props.onUpdate).toHaveBeenCalledWith("n", {
      type: "bookmark",
      name: "TikTok",
      site: "tiktok",
      links: ["@a", "b"],
      tags: ["work"],
    });
  });

  it("opens edit with the entry's tags filled in", async () => {
    const { stdin, frame, unmount } = renderHome({
      entries: [{ ...entries[0], tags: ["work", "banking"] }],
    });
    cleanup = unmount;
    await tick();

    await type(stdin, ENTER, "e");
    expect(frame()).toContain("Edit entry");
    expect(frame()).toContain("work, banking");
  });
});
