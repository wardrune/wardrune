import { useInput as useInkInput } from "ink";
import { createContext, useContext } from "react";

/** True while a fill or agent prompt covers the screen, which stays mounted underneath. */
export const InputPaused = createContext(false);

/** Ink's `useInput`, muted while `InputPaused` is true. Screens use this, not Ink's. */
export function useInput(...[handler, options]: Parameters<typeof useInkInput>): void {
  const paused = useContext(InputPaused);
  useInkInput(handler, { ...options, isActive: !paused && (options?.isActive ?? true) });
}
