import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { emergencyKit } from "./emergencyKit.js";

describe("emergencyKit", () => {
  const home = process.env.WARDRUNE_HOME;
  beforeEach(() => {
    process.env.WARDRUNE_HOME = "/tmp/wr-kit";
  });
  afterEach(() => {
    if (home === undefined) delete process.env.WARDRUNE_HOME;
    else process.env.WARDRUNE_HOME = home;
  });

  it("lists the vault, backups, restore steps and a blank master password line", () => {
    const kit = emergencyKit(
      { WARDRUNE_BACKUP_DIR: "/Volumes/usb", WARDRUNE_BACKUP_KEEP: "3" },
      new Date("2026-12-06T00:00:00Z"),
    );
    expect(kit).toContain("/tmp/wr-kit/vault.json");
    expect(kit).toContain("/Volumes/usb (newest 3");
    expect(kit).toContain("wardrune restore <path-to-copy>");
    expect(kit).toContain("Printed: 2026-12-06");
    expect(kit).toMatch(/MASTER PASSWORD[^\n]*\n\n {2}_{20,}/);
  });

  it("says when auto-backup is off", () => {
    expect(emergencyKit({})).toContain("Auto-backups:   not set up");
  });
});
