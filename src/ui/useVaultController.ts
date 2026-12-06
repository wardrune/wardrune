import { useState, useSyncExternalStore } from "react";
import type { VaultSession } from "../types.js";
import { type SecretSession, VaultController } from "../vaultController.js";

/** Use the given controller (or one per mounted App); re-renders when the session changes. */
export function useVaultController(
  provided?: VaultController,
): [VaultController, VaultSession | null, SecretSession | null] {
  const [controller] = useState(() => provided ?? new VaultController());
  const session = useSyncExternalStore(controller.subscribe, controller.getSession);
  const secret = useSyncExternalStore(controller.subscribe, controller.getSecret);
  return [controller, session, secret];
}
