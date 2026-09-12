/** Drop the in-memory session so the TUI can reuse Unlock without quitting. */
export function lockSession(): { screen: "unlock"; session: null } {
  return { screen: "unlock", session: null };
}
