import { PassThrough } from "node:stream";
import { useContext, useEffect, useRef, type ReactNode } from "react";
import { Box, measureElement, type DOMElement } from "ink";
import { InputPaused } from "./useInput.js";

export type MouseEvent = {
  x: number;
  y: number;
  button: "left" | "other";
  press: boolean;
};

type MouseHandler = (event: MouseEvent) => void;

const handlers = new Set<MouseHandler>();

const ESC = "\u001b";
const SGR_MOUSE_RE = new RegExp(`${ESC}\\[<(\\d+);(\\d+);(\\d+)([Mm])`, "g");
const INCOMPLETE_CSI = new RegExp(`${ESC}\\[(?:<(?:\\d+(?:;\\d+(?:;\\d+)?)?)?)?$`);

export function subscribeMouse(handler: MouseHandler): () => void {
  handlers.add(handler);
  return () => {
    handlers.delete(handler);
  };
}

export function dispatchMouse(event: MouseEvent): void {
  for (const handler of handlers) {
    handler(event);
  }
}

function parseButton(code: number): MouseEvent["button"] {
  // A left press may include Shift, Alt, or Ctrl, but never wheel or motion bits.
  return (code & ~28) === 0 ? "left" : "other";
}

export function extractMouse(buffer: string): {
  events: MouseEvent[];
  output: string;
  pending: string;
} {
  const incomplete = buffer.match(INCOMPLETE_CSI);
  let complete = buffer;
  let pending = "";
  if (incomplete) {
    pending = incomplete[0];
    complete = buffer.slice(0, -pending.length);
  }

  const events: MouseEvent[] = [];
  const output = complete.replace(SGR_MOUSE_RE, (_match, btn, col, row, flag) => {
    events.push({
      x: Number(col) - 1,
      y: Number(row) - 1,
      button: parseButton(Number(btn)),
      press: flag === "M",
    });
    return "";
  });

  return { events, output, pending };
}

export function enableMouseTracking(): void {
  process.stdout.write("\x1b[?1000h\x1b[?1006h");
}

export function disableMouseTracking(): void {
  process.stdout.write("\x1b[?1006l\x1b[?1000l");
}

export function installMouseStdin(): NodeJS.ReadStream {
  const tty = process.stdin;
  const filtered = new PassThrough();

  Object.defineProperty(filtered, "isTTY", {
    get: () => tty.isTTY,
  });
  Object.defineProperty(filtered, "isRaw", {
    get: () => tty.isRaw,
  });

  (
    filtered as PassThrough & {
      setRawMode: (mode: boolean) => NodeJS.ReadStream;
    }
  ).setRawMode = (mode: boolean) => {
    if (tty.setRawMode) {
      tty.setRawMode(mode);
    }
    return tty;
  };
  (filtered as PassThrough & { ref: () => void }).ref = () => {
    tty.ref();
  };
  (filtered as PassThrough & { unref: () => void }).unref = () => {
    tty.unref();
  };

  let leftover = "";
  tty.setEncoding("utf8");
  tty.on("data", (chunk: string | Buffer) => {
    leftover += chunk.toString();
    const { events, output, pending } = extractMouse(leftover);
    leftover = pending;
    for (const event of events) {
      dispatchMouse(event);
    }
    if (output.length > 0) {
      filtered.write(output);
    }
  });
  // A 'data' listener doesn't restart a stream something paused on purpose (readline's
  // close does), e.g. when `agent setup` starts the TUI after its prompts.
  tty.resume();

  return filtered as unknown as NodeJS.ReadStream;
}

export function useMouse(onEvent: MouseHandler, enabled = true): void {
  const active = !useContext(InputPaused) && enabled;
  const callback = useRef(onEvent);
  callback.current = onEvent;

  useEffect(() => {
    if (!active) {
      return;
    }
    return subscribeMouse((event) => {
      callback.current(event);
    });
  }, [active]);
}

export function Clickable({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  const ref = useRef<DOMElement>(null);
  useMouse((event) => {
    if (!event.press || event.button !== "left" || !ref.current) {
      return;
    }
    const metrics = measureElement(ref.current);
    if (metrics.width === 0 && metrics.height === 0) {
      return;
    }
    if (
      event.x >= metrics.x &&
      event.x < metrics.x + metrics.width &&
      event.y >= metrics.y &&
      event.y < metrics.y + metrics.height
    ) {
      onClick();
    }
  });

  return <Box ref={ref}>{children}</Box>;
}
