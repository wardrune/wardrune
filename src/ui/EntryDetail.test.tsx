import { afterEach, describe, expect, it, vi } from "vitest";
import type { VaultEntry } from "../types.js";
import { EntryDetail } from "./EntryDetail.js";
import { type FakeStdin, renderInTerminal } from "./fakeTerminal.js";

vi.mock("../opener.js", () => ({ openUrl: vi.fn(() => Promise.resolve()) }));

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
