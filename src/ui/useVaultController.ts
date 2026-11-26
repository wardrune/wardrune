import { useState, useSyncExternalStore } from "react";
import type { VaultSession } from "../types.js";
import { VaultController } from "../vaultController.js";

/** One controller per mounted App; re-renders when the session changes. */
export function useVaultController(): [VaultController, VaultSession | null] {
  const [controller] = useState(() => new VaultController());
  const session = useSyncExternalStore(controller.subscribe, controller.getSession);
  return [controller, session];
}
