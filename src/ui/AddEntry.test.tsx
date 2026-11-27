import { render } from "ink-testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EntryFields } from "../types.js";
import { AddEntry } from "./AddEntry.js";

const TAB = "\t";
const CTRL_G = "\u0007";
const CTRL_S = "\u0013";
const RIGHT = "\u001b[C";
const ENTER = "\r";
const UP = "\u001b[A";
const LEFT = "\u001b[D";

const tick = () => new Promise((resolve) => setTimeout(resolve, 25));

async function type(stdin: { write: (data: string) => void }, ...keys: string[]) {
  for (const key of keys) {
    stdin.write(key);
    await tick();
  }
}

describe("AddEntry", () => {
  let cleanup: (() => void) | undefined;

  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
  });

  it("requires a name before saving", async () => {
    const onSave = vi.fn();
    const { stdin, lastFrame, unmount } = render(<AddEntry onCancel={vi.fn()} onSave={onSave} />);
    cleanup = unmount;
    await tick();

    await type(stdin, CTRL_S);
    expect(lastFrame()).toContain("Name is required");
    expect(onSave).not.toHaveBeenCalled();
  });

  it("Ctrl+G fills a generated password that saves with the entry", async () => {
    const onSave = vi.fn<(fields: EntryFields) => void>();
    const { stdin, lastFrame, unmount } = render(<AddEntry onCancel={vi.fn()} onSave={onSave} />);
    cleanup = unmount;
    await tick();

    // type → name
    await type(stdin, TAB, "m", "a", "i", "l");
    await type(stdin, CTRL_G);
    expect(lastFrame()).toContain("•".repeat(20));

    await type(stdin, CTRL_S);
    expect(onSave).toHaveBeenCalledTimes(1);
    const saved = onSave.mock.calls[0][0];
    expect(saved).toMatchObject({ type: "password", name: "mail" });
    expect(saved.type === "password" && saved.password).toHaveLength(20);
  });

  it("locks the type when editing", async () => {
    const { lastFrame, unmount } = render(
      <AddEntry
        title="Edit entry."
        initial={{ type: "note", name: "n", body: "b" }}
        onCancel={vi.fn()}
        onSave={vi.fn()}
      />,
    );
    cleanup = unmount;
    await tick();
    expect(lastFrame()).toContain("Edit entry");
    expect(lastFrame()).not.toContain("◂");
  });

  it("creates a bookmark with a site and one link per line", async () => {
    const onSave = vi.fn<(fields: EntryFields) => void>();
    const { stdin, lastFrame, unmount } = render(<AddEntry onCancel={vi.fn()} onSave={onSave} />);
    cleanup = unmount;
    await tick();

    // password → api key → note → bookmarks
    await type(stdin, RIGHT, RIGHT, RIGHT);
    expect(lastFrame()).toContain("bookmarks");

    await type(stdin, TAB, "t", "t", TAB);
    expect(lastFrame()).toContain("TikTok");
    await type(stdin, RIGHT);
    expect(lastFrame()).toContain("Instagram");

    await type(stdin, TAB, "@", "a", ENTER, "b", ENTER, CTRL_S);
    expect(onSave).toHaveBeenCalledWith({
      type: "bookmark",
      name: "tt",
      site: "instagram",
      links: ["@a", "b"],
    });
  });

  it("edits a note body in the middle and ↑ on the first line returns to name", async () => {
    const onSave = vi.fn<(fields: EntryFields) => void>();
    const { stdin, lastFrame, unmount } = render(
      <AddEntry
        initial={{ type: "note", name: "n", body: "line1\nline2" }}
        onCancel={vi.fn()}
        onSave={onSave}
      />,
    );
    cleanup = unmount;
    await tick();

    // name → body; cursor starts at the end of the body
    await type(stdin, TAB, UP, LEFT, "!");
    expect(lastFrame()).toContain("line!1");
    await type(stdin, UP, "x", CTRL_S);
    expect(onSave).toHaveBeenCalledWith({ type: "note", name: "nx", body: "line!1\nline2" });
  });

  it("requires at least one bookmark link", async () => {
    const onSave = vi.fn();
    const { stdin, lastFrame, unmount } = render(
      <AddEntry
        initial={{ type: "bookmark", name: "x", site: "x", links: [] }}
        onCancel={vi.fn()}
        onSave={onSave}
      />,
    );
    cleanup = unmount;
    await tick();
    await type(stdin, CTRL_S);
    expect(lastFrame()).toContain("Add at least one link");
    expect(onSave).not.toHaveBeenCalled();
  });
});
