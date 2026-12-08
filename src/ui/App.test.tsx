import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { render } from "ink-testing-library";
import { expect, it, vi } from "vitest";
import { VaultController } from "../vaultController.js";
import { App } from "./App.js";
import { FILL_ARM_MS } from "./FillPrompt.js";

vi.mock("./mouse.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./mouse.js")>()),
  enableMouseTracking: vi.fn(),
  disableMouseTracking: vi.fn(),
}));

const tick = () => new Promise((resolve) => setTimeout(resolve, 45));

it("keeps Unlock visible when a pending entry save completes after idle lock", async () => {
  const home = await mkdtemp(join(tmpdir(), "wardrune-app-"));
  vi.stubEnv("WARDRUNE_HOME", home);
  vi.stubEnv("WARDRUNE_IDLE_LOCK_MS", "250");
  const vault = new VaultController({ clearClipboard: async () => {} });
  let view: ReturnType<typeof render> | undefined;
  try {
    await vault.create("test-only");
    vault.lock();
    let finishSave!: () => void;
    const pendingSave = new Promise<void>((resolve) => {
      finishSave = resolve;
    });
    const save = vi.spyOn(vault, "add").mockReturnValue(pendingSave);
    const app = render(<App controller={vault} />);
    view = app;
    await tick();
    app.stdin.write("test-only");
    await tick();
    app.stdin.write("\r");
    await vi.waitFor(() => expect(app.lastFrame()).toContain("Entries"));
    await tick();
    for (const key of ["a", "\t", "Test entry", "\u0007", "\u0013"]) {
      app.stdin.write(key);
      await tick();
    }
    await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(vault.getSession()).toBeNull(), { timeout: 2200 });
    await vi.waitFor(() => expect(app.lastFrame()).toContain("Enter unlock"));

    finishSave();
    await tick();
    expect(app.lastFrame()).toContain("Enter unlock");
    expect(app.lastFrame()).not.toContain("Entry saved");
  } finally {
    view?.unmount();
    vi.unstubAllEnvs();
    await rm(home, { force: true, recursive: true });
  }
});

it("opens the inner vault only after the full key sequence", async () => {
  const home = await mkdtemp(join(tmpdir(), "wardrune-app-"));
  vi.stubEnv("WARDRUNE_HOME", home);
  const vault = new VaultController({ clearClipboard: async () => {} });
  let view: ReturnType<typeof render> | undefined;
  try {
    await vault.create("test-only");
    await vault.add({ type: "note", name: "visible", body: "x" });
    const app = render(<App controller={vault} />);
    view = app;
    await tick();
    const press = async (keys: string[]) => {
      for (const key of keys) {
        app.stdin.write(key);
        await tick();
      }
    };
    const [up, down, right, left] = ["\u001B[A", "\u001B[B", "\u001B[C", "\u001B[D"];

    // A broken sequence leaves `b` and `a` to the list: `a` opens Add.
    await press([up, up, down, down, left, right, down, "a"]);
    await vi.waitFor(() => expect(app.lastFrame()).toContain("Add an entry"));
    await press(["\u001B"]);
    await vi.waitFor(() => expect(app.lastFrame()).toContain("visible"));

    await press([up, up, down, down, left, right, left, right, "b", "a"]);
    await vi.waitFor(() => expect(app.lastFrame()).toContain("Enter unlock"));
    await press(["inner", "\r", "inner", "\r"]);
    await vi.waitFor(() => expect(vault.getSecret()).not.toBeNull());
    // Still on the public default: offered a private sequence; Esc skips.
    await vi.waitFor(() => expect(app.lastFrame()).toContain("Record your own?"));
    await press(["\u001B"]);
    await vi.waitFor(() => expect(app.lastFrame()).toContain("No entries yet"));
    expect(app.lastFrame()).not.toContain("visible");
    await vi.waitFor(() => expect(vault.usesDefaultSequence()).toBe(false));
  } finally {
    view?.unmount();
    vi.unstubAllEnvs();
    await rm(home, { force: true, recursive: true });
  }
});

it("shows a skipped auto-backup on the home list", async () => {
  const home = await mkdtemp(join(tmpdir(), "wardrune-app-"));
  vi.stubEnv("WARDRUNE_HOME", home);
  vi.stubEnv("WARDRUNE_BACKUP_DIR", join(home, "unplugged"));
  const vault = new VaultController({ clearClipboard: async () => {} });
  const app = render(<App controller={vault} />);
  try {
    await vault.create("test-only");
    await vault.add({ type: "note", name: "visible", body: "x" });
    await vi.waitFor(() => expect(app.lastFrame()).toContain("Auto-backup skipped"));
  } finally {
    app.unmount();
    vi.unstubAllEnvs();
    await rm(home, { force: true, recursive: true });
  }
});

it("asks before filling a browser login and locks away a pending request", async () => {
  const home = await mkdtemp(join(tmpdir(), "wardrune-app-"));
  vi.stubEnv("WARDRUNE_HOME", home);
  const vault = new VaultController({ clearClipboard: async () => {} });
  let view: ReturnType<typeof render> | undefined;
  try {
    await vault.create("test-only");
    const login = { type: "password", username: "me", password: "pw", url: "github.com" } as const;
    await vault.add({ ...login, name: "GitHub" });
    await vault.add({ ...login, name: "GitHub work", username: "work", password: "pw2" });
    const app = render(<App controller={vault} />);
    view = app;
    await tick();

    const reply = vault.fill.request("https://github.com/login");
    await vi.waitFor(() => expect(app.lastFrame()).toContain("https://github.com"));
    expect(app.lastFrame()).toContain("GitHub work");
    expect(app.lastFrame()).not.toContain("pw2");
    app.stdin.write("\u001B[B");
    await tick();
    // A key typed for the screen the prompt replaced must not approve it.
    app.stdin.write("y");
    await vi.waitFor(() => expect(app.lastFrame()).toContain("Prompt just opened"));
    expect(vault.fill.getPending()).not.toBeNull();
    await new Promise((resolve) => setTimeout(resolve, FILL_ARM_MS));
    app.stdin.write("y");
    expect(await reply).toEqual({ ok: true, username: "work", password: "pw2" });
    await vi.waitFor(() => expect(app.lastFrame()).toContain("Entries"));

    const locked = vault.fill.request("https://github.com/");
    await vi.waitFor(() => expect(app.lastFrame()).toContain("Browser fill"));
    app.stdin.write("l");
    expect(await locked).toEqual({ ok: false, reason: "locked" });
    await vi.waitFor(() => expect(app.lastFrame()).toContain("Enter unlock"));
    expect(await vault.fill.request("https://github.com/")).toEqual({
      ok: false,
      reason: "locked",
    });
  } finally {
    view?.unmount();
    vi.unstubAllEnvs();
    await rm(home, { force: true, recursive: true });
  }
});

it("keeps a half-typed form under a prompt", async () => {
  const home = await mkdtemp(join(tmpdir(), "wardrune-app-"));
  vi.stubEnv("WARDRUNE_HOME", home);
  const vault = new VaultController({ clearClipboard: async () => {} });
  let view: ReturnType<typeof render> | undefined;
  try {
    await vault.create("test-only");
    await vault.add({
      type: "password",
      name: "GitHub",
      username: "me",
      password: "pw",
      url: "github.com",
    });
    const app = render(<App controller={vault} />);
    view = app;
    await tick();
    for (const key of ["a", "\t", "Half typed"]) {
      app.stdin.write(key);
      await tick();
    }
    await vi.waitFor(() => expect(app.lastFrame()).toContain("Half typed"));

    const reply = vault.fill.request("https://github.com/login");
    await vi.waitFor(() => expect(app.lastFrame()).toContain("Browser fill"));
    // Keys go to the prompt only, not the form underneath.
    app.stdin.write("n");
    expect(await reply).toMatchObject({ ok: false });
    await vi.waitFor(() => expect(app.lastFrame()).toContain("Half typed"));
    expect(app.lastFrame()).not.toContain("Half typedn");
  } finally {
    view?.unmount();
    vi.unstubAllEnvs();
    await rm(home, { force: true, recursive: true });
  }
});

it("asks before an agent uses a credential, then shows it under Agent activity", async () => {
  const home = await mkdtemp(join(tmpdir(), "wardrune-app-"));
  vi.stubEnv("WARDRUNE_HOME", home);
  vi.stubEnv("WARDRUNE_AGENT_BROKER", "1");
  const vault = new VaultController({
    clearClipboard: async () => {},
    agentCurl: async () => ({ code: 0, stdout: "{}\n200", stderr: "" }),
  });
  let view: ReturnType<typeof render> | undefined;
  try {
    await vault.create("test-only");
    await vault.add({
      type: "apiKey",
      name: "github",
      key: "ghp_SECRETvalue1234567890",
      url: "https://api.github.com",
      tags: ["agent"],
    });
    const app = render(<App controller={vault} />);
    view = app;
    await tick();

    const reply = vault.agentRequest({
      v: 1,
      type: "agent-use",
      credential: "github",
      method: "GET",
      url: "https://api.github.com/user?per_page=1",
      headers: { Authorization: "Bearer {{github}}" },
    });
    await vi.waitFor(() => expect(app.lastFrame()).toContain("Agent request"));
    expect(app.lastFrame()).toContain("GET https://api.github.com/user?per_page=1");
    expect(app.lastFrame()).not.toContain("ghp_SECRET");
    app.stdin.write("\u001B[B"); // 15 minutes
    await new Promise((resolve) => setTimeout(resolve, FILL_ARM_MS));
    app.stdin.write("y");
    expect(await reply).toMatchObject({ ok: true, status: 200 });
    await vi.waitFor(() => expect(app.lastFrame()).toContain("Entries"));

    // Vault menu → Agent activity (8th item).
    app.stdin.write("\t");
    await tick();
    app.stdin.write("\r");
    await vi.waitFor(() => expect(app.lastFrame()).toContain("› Create encrypted backup"));
    for (let i = 0; i < 7; i++) {
      app.stdin.write("\u001B[B");
      await tick();
    }
    await vi.waitFor(() => expect(app.lastFrame()).toContain("› Agent activity"));
    app.stdin.write("\r");
    await vi.waitFor(() => expect(app.lastFrame()).toContain("GET https://api.github.com/user"));
    expect(app.lastFrame()).toContain("200");
    expect(app.lastFrame()).not.toContain("ghp_SECRET");
  } finally {
    view?.unmount();
    vi.unstubAllEnvs();
    await rm(home, { force: true, recursive: true });
  }
});

it("records a private sequence, and opens by passphrase when it is forgotten", async () => {
  const home = await mkdtemp(join(tmpdir(), "wardrune-app-"));
  vi.stubEnv("WARDRUNE_HOME", home);
  const vault = new VaultController({ clearClipboard: async () => {} });
  let view: ReturnType<typeof render> | undefined;
  try {
    await vault.create("test-only");
    await vault.add({ type: "note", name: "visible", body: "x" });
    const app = render(<App controller={vault} />);
    view = app;
    await tick();
    const press = async (keys: string[]) => {
      for (const key of keys) {
        app.stdin.write(key);
        await tick();
      }
    };
    const [up, down, right, left] = ["\u001B[A", "\u001B[B", "\u001B[C", "\u001B[D"];
    const konami = [up, up, down, down, left, right, left, right, "b", "a"];
    const mine = [left, left, right, down, down, up, "z"];

    await press([...konami, "inner", "\r", "inner", "\r"]);
    await vi.waitFor(() => expect(app.lastFrame()).toContain("Record your own?"));
    await tick(); // Ink attaches the new screen's key handler just after its first frame.
    await press(["\r"]);
    await vi.waitFor(() => expect(app.lastFrame()).toContain("Press the new sequence"));
    await press([left, "\r"]);
    await vi.waitFor(() => expect(app.lastFrame()).toContain("at least 6 arrow"));
    await press(["\u007F", ...mine, "\r"]);
    await vi.waitFor(() => expect(app.lastFrame()).toContain("Press it again"));
    await press([...mine, "\r"]);
    // The confirm screen shows the keys too; wait for the save itself.
    await vi.waitFor(() => expect(app.lastFrame()).toContain("Saved"));
    expect(app.lastFrame()).toContain("← ← → ↓ ↓ ↑ z");
    expect(vault.secretSequence()).toEqual(["left", "left", "right", "down", "down", "up", "z"]);
    await press(["\r"]);
    vault.closeSecret();
    await vi.waitFor(() => expect(app.lastFrame()).toContain("visible"));

    // The public default no longer opens the prompt; the private one does.
    await press(konami);
    await tick();
    expect(app.lastFrame()).not.toContain("Enter unlock");
    await press(["\u001B", ...mine]);
    await vi.waitFor(() => expect(app.lastFrame()).toContain("Enter unlock"));
    // The gate keeps the main vault's look; only the inner vault is restyled.
    expect(app.lastFrame()).toContain("ᛉ WARDRUNE");
    await press(["\u001B"]);

    // Vault menu → Change master password; the inner passphrase in "current" opens it.
    await press(["\t", "\r", down, down, down, down, "\r"]);
    await vi.waitFor(() => expect(app.lastFrame()).toContain("Re-seals the vault"));
    await press(["inner", "\r"]);
    await vi.waitFor(() => expect(vault.getSecret()).not.toBeNull());
    await vi.waitFor(() => expect(app.lastFrame()).toContain("No entries yet"));
    expect(app.lastFrame()).toContain("ᛟ WARDRUNE");
    vault.closeSecret();
    await vi.waitFor(() => expect(app.lastFrame()).toContain("ᛉ WARDRUNE"));
  } finally {
    view?.unmount();
    vi.unstubAllEnvs();
    await rm(home, { force: true, recursive: true });
  }
});
