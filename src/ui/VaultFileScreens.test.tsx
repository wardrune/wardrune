import { render } from "ink-testing-library";
import { expect, it, vi } from "vitest";
import { Export } from "./Export.js";
import { Restore } from "./Restore.js";

const tick = () => new Promise((resolve) => setTimeout(resolve, 45));
// Ink attaches a newly active input's listener in a passive effect, after the frame shows.
// After an async state change, let effects flush before typing or the key is dropped.

it("restores over an existing vault only after confirmation", async () => {
  const onRestore = vi.fn();
  const onCancel = vi.fn();
  const view = render(
    <Restore defaultPath="backup.json" overwrite onRestore={onRestore} onCancel={onCancel} />,
  );
  try {
    await tick();
    view.stdin.write("\r");
    await tick();
    expect(view.lastFrame()).toContain("Overwrite the existing vault?");
    expect(onRestore).not.toHaveBeenCalled();

    view.stdin.write("n");
    await tick();
    expect(view.lastFrame()).toContain("Enter restore");
    expect(onCancel).not.toHaveBeenCalled();

    view.stdin.write("\r");
    await tick();
    view.stdin.write("y");
    await tick();
    expect(onRestore).toHaveBeenCalledExactlyOnceWith("backup.json", { force: true });
  } finally {
    view.unmount();
  }
});

it("requires export confirmation and clears the master password on failure", async () => {
  const onExport = vi.fn().mockRejectedValue(new Error("Invalid master password"));
  const view = render(
    <Export
      defaultPath="export.json"
      fileExists={() => true}
      onCancel={vi.fn()}
      onExport={onExport}
    />,
  );
  try {
    await tick();
    view.stdin.write("\r");
    await tick();
    view.stdin.write("test-only");
    await tick();
    expect(view.lastFrame()).not.toContain("test-only");
    view.stdin.write("\r");
    await tick();
    expect(view.lastFrame()).toContain("Enter/y overwrite");
    expect(onExport).not.toHaveBeenCalled();

    view.stdin.write("y");
    await vi.waitFor(() => expect(view.lastFrame()).toContain("Invalid master password"));
    expect(onExport).toHaveBeenCalledExactlyOnceWith("export.json", "test-only", { force: true });

    await tick();
    view.stdin.write("\r");
    await vi.waitFor(() => expect(view.lastFrame()).toContain("Enter your master password"));
  } finally {
    view.unmount();
  }
});
