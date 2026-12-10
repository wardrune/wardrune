import { afterEach, describe, expect, it, vi } from "vitest";
import type { VaultEntry } from "../types.js";
import { CLIPBOARD_CLEAR_DELAY_MS, copyToClipboard } from "../clipboard.js";
import { EntryDetail } from "./EntryDetail.js";
import { type FakeStdin, renderInTerminal } from "./fakeTerminal.js";

vi.mock("../opener.js", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));
vi.mock("../clipboard.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../clipboard.js")>()),
  copyToClipboard: vi.fn(() => Promise.resolve()),
}));

const DOWN = "\u001b[B";
const UP = "\u001b[A";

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
  const app = renderInTerminal(
    <EntryDetail
      entry={bookmark}
      onBack={vi.fn()}
      onEdit={vi.fn()}
      onDelete={vi.fn()}
      onTogglePin={vi.fn()}
      onLock={vi.fn()}
    />,
    columns,
    rows,
  );
  unmount = app.unmount;
  return app;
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

  it("wraps whole toolbar buttons and keeps the selected link visible", async () => {
    const { stdin, frame } = mount(32, 18);
    await vi.waitFor(() => expect(frame()).toContain("[ More ]"));
    for (const label of ["Open", "Copy link", "Edit", "More", "Lock"]) {
      expect(frame()).toContain(`[ ${label} ]`);
    }

    await press(stdin, UP);
    await vi.waitFor(() => expect(frame()).toMatch(/▸\s*user40/));
    expect(frame()).toContain("[ More ]");
  });
});

describe("EntryDetail TOTP", () => {
  it("masks the secret, shows the live code, and copies it with t", async () => {
    const entry: VaultEntry = {
      id: "p",
      createdAt: "2026-01-03T00:00:00.000Z",
      type: "password",
      name: "mail",
      username: "me",
      password: "pw",
      url: "",
      totp: "JBSWY3DPEHPK3PXP",
    };
    const app = renderInTerminal(
      <EntryDetail
        entry={entry}
        onBack={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onTogglePin={vi.fn()}
        onLock={vi.fn()}
      />,
      100,
      20,
    );
    unmount = app.unmount;
    await tick();
    expect(app.frame()).not.toContain("JBSWY3DPEHPK3PXP");
    expect(app.frame()).toMatch(/code\s+\d{6} · \d+s/);
    await press(app.stdin, "t");
    expect(copyToClipboard).toHaveBeenCalledWith(
      expect.stringMatching(/^\d{6}$/),
      expect.anything(),
    );
    expect(app.frame()).toContain("copied code");
  });
});

describe("EntryDetail attachments", () => {
  it("lists attached files and offers save and remove in More", async () => {
    const entry: VaultEntry = {
      id: "n",
      createdAt: "2026-01-03T00:00:00.000Z",
      type: "note",
      name: "github",
      body: "codes",
      attachments: [
        {
          id: "a",
          name: "recovery.txt",
          size: 2048,
          addedAt: "2026-01-03T00:00:00.000Z",
          data: "",
        },
      ],
    };
    const app = renderInTerminal(
      <EntryDetail
        entry={entry}
        onBack={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onTogglePin={vi.fn()}
        onLock={vi.fn()}
        onAttach={vi.fn(() => Promise.resolve())}
        onSaveAttachment={vi.fn(() => Promise.resolve("/x"))}
        onRemoveAttachment={vi.fn(() => Promise.resolve())}
      />,
      100,
      30,
    );
    unmount = app.unmount;
    await tick();
    expect(app.frame()).toContain("recovery.txt · 2.0 KiB");
    await press(app.stdin, "\t");
    await press(app.stdin, "\r");
    const menu = app.frame();
    expect(menu).toContain("Attach file");
    expect(menu).toContain("Save recovery.txt");
    expect(menu).toContain("Remove recovery.txt");
  });
});

describe("EntryDetail password history", () => {
  it("masks previous passwords and copies one by number", async () => {
    const entry: VaultEntry = {
      id: "p",
      createdAt: "2026-01-03T00:00:00.000Z",
      type: "password",
      name: "mail",
      username: "me",
      password: "current",
      url: "",
      passwordHistory: [{ password: "oldsecret", replacedAt: "2026-02-01T00:00:00.000Z" }],
    };
    const app = renderInTerminal(
      <EntryDetail
        entry={entry}
        onBack={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onTogglePin={vi.fn()}
        onLock={vi.fn()}
      />,
      100,
      20,
    );
    unmount = app.unmount;
    await tick();
    expect(app.frame()).toContain("previous passwords");
    expect(app.frame()).toContain("replaced 2026-02-01");
    expect(app.frame()).not.toContain("oldsecret");
    await press(app.stdin, "1");
    expect(copyToClipboard).toHaveBeenCalledWith("oldsecret", expect.anything());
    expect(app.frame()).toContain("copied previous password 1");
    await press(app.stdin, "r");
    expect(app.frame()).toContain("oldsecret");
  });
});

describe("EntryDetail reveal", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("hides a revealed password again after the clipboard delay", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const entry: VaultEntry = {
      id: "p",
      createdAt: "2026-01-03T00:00:00.000Z",
      type: "password",
      name: "mail",
      username: "me",
      password: "s3cret-value",
      url: "",
    };
    const app = renderInTerminal(
      <EntryDetail
        entry={entry}
        onBack={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onTogglePin={vi.fn()}
        onLock={vi.fn()}
      />,
      100,
      20,
    );
    unmount = app.unmount;
    await tick();
    await press(app.stdin, "r");
    expect(app.frame()).toContain("s3cret-value");
    await vi.advanceTimersByTimeAsync(CLIPBOARD_CLEAR_DELAY_MS - 1000);
    expect(app.frame()).toContain("s3cret-value");
    await vi.advanceTimersByTimeAsync(1000);
    await tick();
    expect(app.frame()).not.toContain("s3cret-value");
  });
});

describe("EntryDetail Send to iPhone off this OS", () => {
  it("shows Send to iPhone dimmed with where it works, and s does nothing", async () => {
    const entry: VaultEntry = {
      id: "p",
      createdAt: "2026-01-03T00:00:00.000Z",
      type: "password",
      name: "mail",
      username: "me",
      password: "pw",
      url: "",
    };
    const app = renderInTerminal(
      <EntryDetail
        entry={entry}
        sendDisabled="macOS only"
        onBack={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onTogglePin={vi.fn()}
        onLock={vi.fn()}
      />,
      140,
      20,
    );
    unmount = app.unmount;
    await tick();
    expect(app.frame()).toContain("Send to iPhone — macOS only");
    expect(app.frame()).toContain("s send to iPhone (macOS only)");
    await press(app.stdin, "s");
    expect(app.frame()).toContain("Send to iPhone — macOS only");
  });
});
