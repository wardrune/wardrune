import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { configDefaults, defineConfig } from "vitest/config";

// Tests restore WARDRUNE_HOME in teardown; with no value to restore they unset it, and a save
// still in flight then lands in the real ~/.wardrune vault. A run-wide temp home prevents that.
export default defineConfig({
  test: {
    // dist/ holds compiled copies of the tests; .claude/worktrees holds other branches' checkouts.
    exclude: [...configDefaults.exclude, "dist/**", ".claude/**"],
    env: {
      WARDRUNE_HOME: mkdtempSync(path.join(os.tmpdir(), "wardrune-test-")),
      // Production saves use N=2^17; the minimum allowed keeps the suite fast.
      WARDRUNE_TEST_SCRYPT_N: String(2 ** 14),
    },
  },
});
