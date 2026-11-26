import { useState, useSyncExternalStore } from "react";
import type { VaultSession } from "../types.js";
import { VaultController } from "../vaultController.js";

/** Use the given controller (or one per mounted App); re-renders when the session changes. */
export function useVaultController(
  provided?: VaultController,
): [VaultController, VaultSession | null] {
  const [controller] = useState(() => provided ?? new VaultController());
  const session = useSyncExternalStore(controller.subscribe, controller.getSession);
  return [controller, session];
}
