import { useStdout, useWindowSize } from "ink";

/**
 * Terminal size that re-renders on resize. A dimension is undefined when stdout
 * does not report it (non-TTY, test stubs), so callers keep content-sized layout.
 */
export function useTerminalSize(): { columns?: number; rows?: number } {
  const { stdout } = useStdout();
  const size = useWindowSize();
  return {
    columns: stdout?.columns ? size.columns : undefined,
    rows: stdout?.rows ? size.rows : undefined,
  };
}
