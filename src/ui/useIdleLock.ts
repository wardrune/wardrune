import { useEffect, useRef } from "react";
import { useInput } from "ink";
import { idleLockMs } from "../idleLock.js";
import { subscribeMouse } from "./mouse.js";

/** While enabled, any key or mouse event resets the idle clock; after idleLockMs() with no keys, call onLock. */
export function useIdleLock(enabled: boolean, onLock: () => void): void {
  const lastActivity = useRef(Date.now());
  const onLockRef = useRef(onLock);
  onLockRef.current = onLock;
  const timeoutMs = idleLockMs();

  useEffect(() => {
    if (enabled) {
      lastActivity.current = Date.now();
    }
  }, [enabled]);

  useInput(
    () => {
      lastActivity.current = Date.now();
    },
    { isActive: enabled },
  );

  // Mouse events are stripped from stdin before Ink sees them, so useInput never fires for them.
  useEffect(() => {
    if (!enabled) {
      return;
    }
    return subscribeMouse(() => {
      lastActivity.current = Date.now();
    });
  }, [enabled]);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    const id = setInterval(() => {
      if (Date.now() - lastActivity.current >= timeoutMs) {
        onLockRef.current();
      }
    }, 1000);
    return () => {
      clearInterval(id);
    };
  }, [enabled, timeoutMs]);
}
