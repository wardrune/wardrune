import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "ink-testing-library";
import { Text } from "ink";
import { dispatchMouse } from "./mouse.js";
import { useIdleLock } from "./useIdleLock.js";

function Probe({ onLock }: { onLock: () => void }) {
  useIdleLock(true, onLock);
  return <Text>x</Text>;
}

describe("useIdleLock", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubEnv("WARDRUNE_IDLE_LOCK_MS", "5000");
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("locks after the idle timeout", () => {
    const onLock = vi.fn();
    const { unmount } = render(<Probe onLock={onLock} />);
    vi.advanceTimersByTime(6000);
    expect(onLock).toHaveBeenCalled();
    unmount();
  });

  it("mouse events reset the idle clock", () => {
    const onLock = vi.fn();
    const { unmount } = render(<Probe onLock={onLock} />);
    for (let i = 0; i < 4; i++) {
      vi.advanceTimersByTime(3000);
      dispatchMouse({ x: 0, y: 0, button: "other", press: true });
    }
    expect(onLock).not.toHaveBeenCalled();
    unmount();
  });
});
