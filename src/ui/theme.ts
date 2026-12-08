/** Shared Ink color tokens — keep the TUI vocabulary small. */
const normal = {
  accent: "yellow",
  danger: "red",
  success: "green",
  label: "gray",
  /** Header rune and the rule under it. */
  mark: "ᛉ",
  rule: "─",
  ruleColor: undefined as string | undefined,
};

/** Inner vault (see `src/secretSequence.ts`): colors and glyphs only, never words. */
const inner: typeof normal = {
  ...normal,
  accent: "magentaBright",
  label: "magenta",
  mark: "ᛟ",
  rule: "═",
  ruleColor: "magenta",
};

export const theme = { ...normal };

export type ThemeColor = string;

/**
 * Swap the palette in place; App calls it on every render before its children,
 * so every screen reads the current one.
 * ponytail: module-level swap, a React context if two vaults ever render at once.
 */
export function applyTheme(innerVault: boolean): void {
  Object.assign(theme, innerVault ? inner : normal);
}
