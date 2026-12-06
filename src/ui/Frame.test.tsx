import { EventEmitter } from "node:events";
import { Text, render } from "ink";
import { afterEach, describe, expect, it } from "vitest";
import { renderInTerminal } from "./fakeTerminal.js";
import { Frame } from "./Frame.js";

/** Minimal TTY-like stdout with a resizable window. */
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
  resize(columns: number, rows: number) {
    this.columns = columns;
    this.rows = rows;
    this.emit("resize");
  }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 25));
let unmount: (() => void) | undefined;
afterEach(() => {
  unmount?.();
  unmount = undefined;
});

function mount(stdout: FakeStdout) {
  const app = render(
    <Frame title="Unlock" footer="FOOTER">
      <Text>body</Text>
    </Frame>,
    {
      stdout: stdout as unknown as NodeJS.WriteStream,
      debug: true,
      patchConsole: false,
    },
  );
  unmount = app.unmount;
}

describe("Frame", () => {
  it("fills the terminal with the footer on the last row", async () => {
    const stdout = new FakeStdout(60, 20);
    mount(stdout);
    await tick();
    const lines = stdout.frames.at(-1)?.split("\n") ?? [];
    expect(lines).toHaveLength(20);
    expect(lines.at(-1)).toContain("FOOTER");
    expect(lines.at(-2)?.trim()).toBe("─".repeat(58));
  });

  it("re-flows when the terminal is resized", async () => {
    const stdout = new FakeStdout(60, 20);
    mount(stdout);
    await tick();
    stdout.resize(40, 12);
    await tick();
    const lines = stdout.frames.at(-1)?.split("\n") ?? [];
    expect(lines).toHaveLength(12);
    expect(lines.at(-1)).toContain("FOOTER");
    expect(lines.at(-2)?.trim()).toBe("─".repeat(38));
  });

  it("centers the logo card when it fits and falls back to the plain header when not", async () => {
    const card = (
      <Frame centered title="Unlock" footer="FOOTER">
        <Text>body</Text>
      </Frame>
    );
    const big = renderInTerminal(card, 60, 30);
    await tick();
    const lines = big.frame().split("\n");
    big.unmount();
    const logo = lines.findIndex((line) => line.includes("╦ ╦╔═╗"));
    expect(logo).toBeGreaterThan(3);
    expect(lines[logo]?.indexOf("╦")).toBeGreaterThan(5);
    expect(lines.at(-1)).toContain("FOOTER");

    const small = renderInTerminal(card, 40, 12);
    await tick();
    const frame = small.frame();
    small.unmount();
    expect(frame).not.toContain("╦ ╦╔═╗");
    expect(frame.split("\n")[0]).toContain("ᛉ WARDRUNE");
  });
});
