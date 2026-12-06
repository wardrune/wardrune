import { render } from "ink-testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ImportPreview } from "../importers/import.js";
import { renderInTerminal } from "./fakeTerminal.js";
import { Import } from "./Import.js";

const tick = () => new Promise((resolve) => setTimeout(resolve, 50));
// Ink attaches a newly active input's listener in a passive effect, after the frame shows.
// After an async state change, let effects flush before typing or the key is dropped.
const preview: ImportPreview = {
  total: 2,
  counts: { password: 1, apiKey: 0, note: 1, bookmark: 0 },
  skipped: [{ row: 4, reason: "Missing name" }],
  duplicates: [2],
};
let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
});

function setup(result = preview) {
  const props = {
    onPreview: vi.fn(async () => result),
    onImport: vi.fn(async () => {}),
    onCancel: vi.fn(),
  };
  const view = render(<Import {...props} />);
  cleanup = view.unmount;
  return { ...view, props, frame: () => view.lastFrame() ?? "" };
}
async function review(view: ReturnType<typeof setup>) {
  await tick();
  view.stdin.write("source.csv");
  await tick();
  view.stdin.write("\r");
  await tick();
}

describe("Import screen", () => {
  it("requires a second confirmation after a safe preview", async () => {
    const view = setup();
    await review(view);
    expect(view.props.onPreview).toHaveBeenCalledWith("source.csv");
    expect(view.props.onImport).not.toHaveBeenCalled();
    expect(view.frame()).toContain("1 passwords");
    expect(view.frame()).toContain("Row 4: skipped");
    expect(view.frame()).toContain("Row 2: possible duplicate");
    view.stdin.write("y");
    await tick();
    expect(view.props.onImport).toHaveBeenCalledWith(preview);
  });

  it("cancels without saving", async () => {
    const view = setup();
    await review(view);
    view.stdin.write("\u001b");
    await tick();
    expect(view.props.onCancel).toHaveBeenCalledOnce();
    expect(view.props.onImport).not.toHaveBeenCalled();
  });

  it("sanitizes preview and save failures", async () => {
    const view = setup();
    view.props.onPreview.mockRejectedValueOnce(new Error("SOURCE_SECRET"));
    await review(view);
    expect(view.frame()).toContain("Could not read import");
    expect(view.frame()).not.toContain("SOURCE_SECRET");
    await tick();
    view.stdin.write("\r");
    await vi.waitFor(() => expect(view.frame()).toContain("Import preview"));
    view.props.onImport.mockRejectedValueOnce(new Error("SOURCE_SECRET"));
    await tick();
    view.stdin.write("y");
    await vi.waitFor(() => expect(view.frame()).toContain("Could not save import"));
    expect(view.frame()).not.toContain("SOURCE_SECRET");
  });

  it("scrolls a long skipped-row preview inside the terminal", async () => {
    const result = {
      ...preview,
      duplicates: [],
      skipped: Array.from({ length: 30 }, (_, i) => ({ row: i + 2, reason: "Missing name" })),
    };
    const view = renderInTerminal(
      <Import onPreview={async () => result} onImport={async () => {}} onCancel={vi.fn()} />,
      80,
      24,
    );
    cleanup = view.unmount;
    await tick();
    view.stdin.write("source.csv");
    await tick();
    view.stdin.write("\r");
    await tick();
    expect(view.frame()).toContain("Row 2: skipped");
    expect(view.frame()).not.toContain("Row 31: skipped");
    for (let i = 0; i < 30; i++) {
      view.stdin.write("\u001b[B");
      await tick();
    }
    expect(view.frame()).toContain("Row 31: skipped");
    expect(view.frame()).toContain("Cancel");
  });

  it("keeps repeated wrapped preview fragments stable while scrolling", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = {
      ...preview,
      duplicates: [],
      skipped: Array.from({ length: 12 }, (_, i) => ({
        row: i + 2,
        reason: "Wrong number of columns",
      })),
    };
    const view = renderInTerminal(
      <Import onPreview={async () => result} onImport={async () => {}} onCancel={vi.fn()} />,
      40,
      24,
    );
    cleanup = view.unmount;
    try {
      await tick();
      view.stdin.write("source.csv");
      await tick();
      view.stdin.write("\r");
      await tick();
      expect(view.frame()).toContain("Row 2: skipped");
      for (let i = 0; i < 24; i++) {
        view.stdin.write("\u001b[B");
        await tick();
      }
      expect(view.frame()).toContain("Row 13: skipped");
      for (let i = 0; i < 24; i++) {
        view.stdin.write("\u001b[A");
        await tick();
      }
      expect(view.frame()).toContain("Row 2: skipped");
      expect(errors.mock.calls.flat().join(" ")).not.toContain("same key");
    } finally {
      errors.mockRestore();
    }
  });

  it("does not save an empty preview", async () => {
    const view = setup({
      ...preview,
      total: 0,
      counts: { password: 0, apiKey: 0, note: 0, bookmark: 0 },
      duplicates: [],
    });
    await review(view);
    view.stdin.write("y");
    await tick();
    expect(view.frame()).toContain("No usable entries");
    expect(view.props.onImport).not.toHaveBeenCalled();
  });
});
