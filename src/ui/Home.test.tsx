import { render } from "ink-testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { VaultEntry } from "../types.js";
import { renderInTerminal } from "./fakeTerminal.js";
import { Home } from "./Home.js";

const opener = vi.hoisted(() => ({ openUrl: vi.fn((_url: string) => Promise.resolve()) }));
vi.mock("../opener.js", () => opener);

const ENTER = "\r";
const ESC = "\u001b";
const DOWN = "\u001b[B";
const TAB = "\t";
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

  it("warns about an expired API key under the list (TIM-182)", async () => {
    const { frame, unmount } = renderHome({
      entries: [
        ...entries,
        {
          id: "k",
          createdAt: "2026-01-01T00:00:00.000Z",
          type: "apiKey",
          name: "openai",
          key: "sk-test",
          url: "",
          expiresAt: "2000-01-01",
        },
      ],
    });
    cleanup = unmount;
    await tick();
    expect(frame()).toContain("⚠ API key openai expired");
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

  it("steps through entry types with t, combines with the filter, and clears with Esc", async () => {
    const { stdin, frame, unmount } = renderHome();
    cleanup = unmount;
    await tick();
    expect(frame()).toContain("type all");

    await type(stdin, "t");
    expect(frame()).toContain("type pass");
    expect(frame()).toContain("github");
    expect(frame()).not.toContain("recovery codes");

    await type(stdin, "t");
    expect(frame()).toContain("type api");
    expect(frame()).toContain("No matches.");

    await type(stdin, "t");
    expect(frame()).toContain("type note");
    expect(frame()).toContain("recovery codes");

    await type(stdin, "/", "g", "i", "t");
    expect(frame()).toContain("No matches.");

    await type(stdin, ESC, ESC);
    expect(frame()).toContain("type all");
    expect(frame()).toContain("github");
    expect(frame()).toContain("recovery codes");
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

  it("deletes from More after confirmation and returns to the list", async () => {
    const { stdin, frame, props, unmount } = renderHome();
    cleanup = unmount;
    await tick();

    await type(stdin, ENTER, TAB, ENTER, DOWN, ENTER);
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
    await type(stdin, ENTER, TAB, ENTER, DOWN, ENTER);

    stdin.write("y");
    stdin.write("y");
    await tick();
    expect(props.onDelete).toHaveBeenCalledExactlyOnceWith("a");
    expect(frame()).toContain("Writing vault");

    finishDeletion();
    await vi.waitFor(() => expect(frame()).toContain("Entries"));
  });

  it("restores an earlier version from More and a deleted entry from the Vault menu", async () => {
    const before = {
      savedAt: "2026-02-01T10:30:00.000Z",
      reason: "edit" as const,
      entry: entries[0],
    };
    const gone = {
      savedAt: "2026-02-02T09:00:00.000Z",
      reason: "delete" as const,
      entry: { ...entries[1], id: "c", name: "old wifi" },
    };
    const restore = vi.fn(() => Promise.resolve());
    const { stdin, frame, unmount } = renderHome({
      history: { versions: [gone, before], deleted: [gone], restore },
    });
    cleanup = unmount;
    await tick();

    await type(stdin, ENTER, TAB, ENTER, DOWN, ENTER);
    expect(frame()).toContain("2026-02-01 10:30 before edit");
    expect(frame()).not.toContain("hunter2");
    await type(stdin, ENTER);
    expect(restore).toHaveBeenCalledWith(before);

    await type(stdin, ESC, TAB, ENTER);
    expect(frame()).toContain("Restore deleted entry");
    for (let i = 0; i < 7; i++) await type(stdin, DOWN);
    await type(stdin, ENTER);
    expect(frame()).toContain("2026-02-02 09:00 old wifi");
    await type(stdin, ENTER);
    expect(restore).toHaveBeenLastCalledWith(gone);
  });

  it("cancels delete with n back to the detail", async () => {
    const { stdin, frame, props, unmount } = renderHome();
    cleanup = unmount;
    await tick();

    await type(stdin, ENTER, TAB, ENTER, DOWN, ENTER, "n");
    expect(props.onDelete).not.toHaveBeenCalled();
    expect(frame()).toContain("octo");
  });

  it("shows a pin failure instead of dropping it", async () => {
    const { stdin, frame, props, unmount } = renderHome({
      onTogglePin: vi.fn(() => Promise.reject(new Error("disk full"))),
    });
    cleanup = unmount;
    await tick();

    await type(stdin, ENTER, TAB, ENTER, ENTER);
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
    await type(stdin, DOWN, ENTER, TAB, ENTER, ENTER, ESC, "\u001b[A");
    expect(props.onTogglePin).toHaveBeenCalledExactlyOnceWith("b");
    expect(frame()).toContain("› pass github");

    rerender(<Home {...props} entries={[entries[0], { ...entries[1], pinned: true }]} />);
    finishPin();
    await vi.waitFor(() => expect(frame()).toContain("★     note recovery codes"));
    expect(frame()).toContain("● › pass github");
  });

  it("routes vault actions through the menu and restores trigger focus on Escape", async () => {
    const { stdin, props, frame, unmount } = renderHome();
    cleanup = unmount;
    await tick();

    for (const key of ["b", "i", "e", "r", "m", "p"]) {
      await type(stdin, key, ESC);
    }
    expect(props.onBackup).not.toHaveBeenCalled();
    expect(props.onImport).not.toHaveBeenCalled();
    expect(props.onExport).not.toHaveBeenCalled();
    expect(props.onRestore).not.toHaveBeenCalled();
    expect(props.onChangeMaster).not.toHaveBeenCalled();
    expect(props.onTogglePin).not.toHaveBeenCalled();

    await type(stdin, TAB, ENTER, "a", "i", "q");
    expect(props.onAdd).not.toHaveBeenCalled();
    expect(frame()).toContain("Create encrypted backup");
    await type(stdin, ESC, ENTER, DOWN, DOWN, DOWN, ENTER);
    expect(props.onExport).toHaveBeenCalledOnce();
    await type(stdin, "l");
    expect(props.onLock).toHaveBeenCalledOnce();
  });

  it("offers selection only for a revealed note and hides it when selection ends", async () => {
    const { stdin, frame, props, unmount } = renderHome();
    cleanup = unmount;
    await tick();

    await type(stdin, DOWN, ENTER, "b", "d", "m", "p", TAB, ENTER);
    expect(frame()).toContain("Convert to bookmarks");
    expect(frame()).not.toContain("Select note text");
    expect(props.onDelete).not.toHaveBeenCalled();
    expect(props.onTogglePin).not.toHaveBeenCalled();
    await type(stdin, ESC, "r", ENTER);
    await vi.waitFor(() => expect(frame()).toContain("Select note text"));
    await type(stdin, DOWN, DOWN);
    expect(frame()).toContain("› Select note text");
    await type(stdin, ENTER);
    expect(frame()).toContain("Esc end selection");
    expect(frame()).toContain("1234 5678");
    await type(stdin, ESC);
    expect(frame()).toContain("recovery codes");
    expect(frame()).not.toContain("1234 5678");
  });

  it("scrolls the Vault menu on a short terminal", async () => {
    const onChangeMaster = vi.fn();
    const noop = () => {};
    const view = renderInTerminal(
      <Home
        entries={entries}
        onAdd={noop}
        onBackup={noop}
        onExport={noop}
        onImport={noop}
        onRestore={noop}
        onChangeMaster={onChangeMaster}
        onLock={noop}
        onUpdate={noop}
        onDelete={noop}
        onTogglePin={noop}
      />,
      40,
      10,
    );
    cleanup = view.unmount;
    await tick();
    await type(view.stdin, TAB, ENTER);
    expect(view.frame()).toContain("Create encrypted backup");
    expect(view.frame()).not.toContain("Change master password");
    await type(view.stdin, DOWN, DOWN, DOWN, DOWN);
    expect(view.frame()).toContain("Change master password");
    expect(view.frame()).toContain("Esc close");
    await type(view.stdin, ENTER);
    expect(onChangeMaster).toHaveBeenCalledOnce();
  });

  it("keeps long names on one row so the selection stays visible beside the preview", async () => {
    const noop = () => {};
    const long: VaultEntry[] = Array.from({ length: 12 }, (_, i) => ({
      id: `long-${i}`,
      createdAt: "2026-01-01T00:00:00.000Z",
      type: "password",
      name: `entry ${String(i).padStart(2, "0")} with a very long descriptive name that wraps`,
      username: "",
      password: "x",
      url: "",
    }));
    const view = renderInTerminal(
      <Home
        entries={long}
        onAdd={noop}
        onBackup={noop}
        onExport={noop}
        onImport={noop}
        onRestore={noop}
        onChangeMaster={noop}
        onLock={noop}
        onUpdate={noop}
        onDelete={noop}
        onTogglePin={noop}
      />,
      100,
      16,
    );
    cleanup = view.unmount;
    await tick();
    await type(view.stdin, ...Array<string>(11).fill(DOWN));
    expect(view.frame()).toContain("› pass entry 11");
    expect(view.frame()).toContain("password  ••••••••");
  });

  it("opens the health check from the Vault menu and edits a flagged entry", async () => {
    const { stdin, frame, unmount } = renderHome();
    cleanup = unmount;
    await tick();
    await type(stdin, TAB, ENTER, DOWN, DOWN, DOWN, DOWN, DOWN, ENTER);
    expect(frame()).toContain("Health check");
    expect(frame()).toContain("› github weak");
    expect(frame()).not.toContain("hunter2");
    await type(stdin, ENTER);
    expect(frame()).toContain("Edit entry");
    await type(stdin, ESC);
    expect(frame()).toContain("› github weak");
  });

  it("keeps every character when keys arrive before a re-render", async () => {
    const { stdin, frame, unmount } = renderHome();
    cleanup = unmount;
    await tick();

    await type(stdin, "/");
    // All three go to the active filter, even when sent together.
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
          links: ["second", "@first", "https://example.com/x"],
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

    // Shown A–Z: @first, https://example.com/x, second.
    await type(stdin, DOWN, DOWN, ENTER);
    expect(opener.openUrl).toHaveBeenCalledWith("https://www.tiktok.com/@second", {
      incognito: undefined,
    });
    expect(frame()).toContain("opened in browser");
  });

  it("converts a note into bookmarks in place from More", async () => {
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

    await type(stdin, ENTER, TAB, ENTER, DOWN, ENTER);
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
