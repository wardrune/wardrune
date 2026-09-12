/** Shared Ink color tokens — keep the TUI vocabulary small. */
export const theme = {
  accent: "yellow",
  danger: "red",
  success: "green",
  label: "gray",
} as const;

export type ThemeColor = (typeof theme)[keyof typeof theme];
