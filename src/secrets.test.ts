import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type SecretEntry, secretFor } from "./clipboard.js";
import { detailFields, displaySecret, maskSecret } from "./secrets.js";

const PASSWORD = "hunter2";
const API_KEY = "sk-test";
const NOTE_BODY = "alpha\nbeta";

function passwordEntry(): SecretEntry {
  return {
    id: "1",
    createdAt: "2026-01-01T00:00:00.000Z",
    type: "password",
    name: "mail",
    username: "ada",
    password: PASSWORD,
    url: "https://mail.example",
  };
}

function apiKeyEntry(): SecretEntry {
  return {
    id: "2",
    createdAt: "2026-01-01T00:00:00.000Z",
    type: "apiKey",
    name: "openai",
    key: API_KEY,
    url: "https://api.example",
  };
}

function noteEntry(): SecretEntry {
  return {
    id: "3",
    createdAt: "2026-01-01T00:00:00.000Z",
    type: "note",
    name: "pin",
    body: NOTE_BODY,
  };
}

function silenceConsole() {
  return {
    log: vi.spyOn(console, "log").mockImplementation(() => {}),
    error: vi.spyOn(console, "error").mockImplementation(() => {}),
    info: vi.spyOn(console, "info").mockImplementation(() => {}),
    debug: vi.spyOn(console, "debug").mockImplementation(() => {}),
  };
}

describe("detail secret masking", () => {
  let previousHome: string | undefined;
  let home: string;

  beforeEach(async () => {
    previousHome = process.env.WARDRUNE_HOME;
    home = await mkdtemp(path.join(os.tmpdir(), "wardrune-"));
    process.env.WARDRUNE_HOME = home;
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    if (previousHome === undefined) {
      delete process.env.WARDRUNE_HOME;
    } else {
      process.env.WARDRUNE_HOME = previousHome;
    }
    await rm(home, { recursive: true, force: true });
  });

  it("masks imported password notes until reveal", () => {
    const entry = {
      ...passwordEntry(),
      type: "password" as const,
      username: "ada",
      password: PASSWORD,
      url: "",
      notes: NOTE_BODY,
    };
    expect(detailFields(entry, false).find((field) => field.label === "notes")).toEqual({
      label: "notes",
      value: "•••••\n••••",
      secret: true,
    });
    expect(detailFields(entry, true).find((field) => field.label === "notes")?.value).toBe(
      NOTE_BODY,
    );
  });

  it("masks non-newline characters and keeps line breaks", () => {
    expect(maskSecret(NOTE_BODY)).toBe("•••••\n••••");
    expect(maskSecret(PASSWORD)).toBe("•••••••");
  });

  it("hides secrets until reveal and never logs them", () => {
    const spies = silenceConsole();

    expect(displaySecret(PASSWORD, false)).toBe("•••••••");
    expect(displaySecret(PASSWORD, true)).toBe(PASSWORD);
    expect(displaySecret("a\u001b]52;c;aGk=\u0007", true)).toBe("a\uFFFD]52;c;aGk=\uFFFD");
    expect(displaySecret("", false)).toBe("—");
    expect(displaySecret("", true)).toBe("—");

    const masked = detailFields(passwordEntry(), false);
    expect(masked).toEqual([
      { label: "username", value: "ada" },
      { label: "password", value: "•••••••", secret: true },
      { label: "url", value: "https://mail.example" },
    ]);
    expect(JSON.stringify(masked)).not.toContain(PASSWORD);

    const revealed = detailFields(passwordEntry(), true);
    expect(revealed.find((row) => row.label === "password")?.value).toBe(PASSWORD);
    expect(revealed.find((row) => row.label === "username")?.value).toBe("ada");

    expect(spies.log).not.toHaveBeenCalled();
    expect(spies.error).not.toHaveBeenCalled();
    expect(spies.info).not.toHaveBeenCalled();
    expect(spies.debug).not.toHaveBeenCalled();
  });

  it("masks api keys and note bodies while leaving other fields visible", () => {
    const maskedKey = detailFields(apiKeyEntry(), false);
    expect(maskedKey).toEqual([
      { label: "key", value: "•••••••", secret: true },
      { label: "url", value: "https://api.example" },
    ]);
    expect(JSON.stringify(maskedKey)).not.toContain(API_KEY);

    const maskedNote = detailFields(noteEntry(), false);
    expect(maskedNote).toEqual([{ label: "body", value: "•••••\n••••", secret: true }]);
    expect(JSON.stringify(maskedNote)).not.toContain("alpha");
    expect(JSON.stringify(maskedNote)).not.toContain("beta");

    expect(detailFields(apiKeyEntry(), true)[0]?.value).toBe(API_KEY);
    expect(detailFields(noteEntry(), true)[0]?.value).toBe(NOTE_BODY);
  });

  it("keeps copy pointing at the live secret while the display is masked", () => {
    expect(secretFor(passwordEntry())).toEqual({
      label: "password",
      value: PASSWORD,
    });
    expect(detailFields(passwordEntry(), false).find((row) => row.secret)?.value).not.toBe(
      PASSWORD,
    );
  });
});
