import { EventEmitter } from "node:events";
import { render } from "ink";
import type { ReactElement } from "react";

/** Test helper: TTY-like stdout with a fixed window, so screens size to it. */
export class FakeStdout extends EventEmitter {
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
}

/** Test helper: raw-mode stdin that Ink's useInput can read from. */
export class FakeStdin extends EventEmitter {
  isTTY = true;
  data: string | null = null;
  write = (data: string) => {
    this.data = data;
    this.emit("readable");
    this.emit("data", data);
  };
  read = () => {
    const { data } = this;
    this.data = null;
    return data;
  };
  setEncoding() {}
  setRawMode() {}
  resume() {}
  pause() {}
  ref() {}
  unref() {}
}

/** Render `node` into a `columns`×`rows` fake terminal; `frame()` is the latest output. */
export function renderInTerminal(node: ReactElement, columns: number, rows: number) {
  const stdout = new FakeStdout(columns, rows);
  const stdin = new FakeStdin();
  const app = render(node, {
    stdout: stdout as unknown as NodeJS.WriteStream,
    stdin: stdin as unknown as NodeJS.ReadStream,
    debug: true,
    patchConsole: false,
  });
  const frame = () => stdout.frames.at(-1) ?? "";
  return { stdin, frame, unmount: app.unmount };
}
