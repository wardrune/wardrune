import { useEffect, useRef } from "react";
import { useInput } from "ink";
import { idleLockMs } from "../idleLock.js";

/** While enabled, any key resets the idle clock; after idleLockMs() with no keys, call onLock. */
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
