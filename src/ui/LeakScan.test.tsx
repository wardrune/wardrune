import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import type { VaultEntry } from "../types.js";
import { renderInTerminal } from "./fakeTerminal.js";
import { LeakScan } from "./LeakScan.js";

const SECRET = "Xq7!vR2#mL9$wT4&";
const dir = mkdtempSync(join(tmpdir(), "wardrune-leakui-"));
let unmount: (() => void) | undefined;
afterEach(() => unmount?.());
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it("scans transcripts and the folder, listing entry name and location without the value", async () => {
  writeFileSync(join(dir, "t.jsonl"), `first\npassword=${SECRET}\n`);
  const entries: VaultEntry[] = [
    {
      type: "password",
      id: "g",
      name: "github",
      username: "",
      password: SECRET,
      url: "",
      createdAt: "x",
    },
  ];
  const view = renderInTerminal(
    <LeakScan
      entries={entries}
      defaultFolder=""
      transcriptDirs={[dir]}
      onBack={vi.fn()}
      onLock={vi.fn()}
    />,
    160,
    24,
  );
  unmount = view.unmount;
  await vi.waitFor(() => expect(view.frame()).toContain("folder"));
  view.stdin.write("\r");
  await vi.waitFor(() => expect(view.frame()).toContain("1 found in 1 files"));
  expect(view.frame()).toContain(`github  ${join(dir, "t.jsonl")}:2`);
  expect(view.frame()).not.toContain(SECRET);
});
