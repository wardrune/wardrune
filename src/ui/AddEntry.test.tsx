import { render } from "ink-testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EntryFields } from "../types.js";
import { AddEntry } from "./AddEntry.js";

const TAB = "\t";
const CTRL_G = "\u0007";
const CTRL_S = "\u0013";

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
});
