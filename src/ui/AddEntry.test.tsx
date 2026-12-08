import { render } from "ink-testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EntryFields } from "../types.js";
import { AddEntry } from "./AddEntry.js";
import { renderInTerminal } from "./fakeTerminal.js";

const TAB = "\t";
const CTRL_G = "\u0007";
const CTRL_S = "\u0013";
const RIGHT = "\u001b[C";
const ENTER = "\r";
const UP = "\u001b[A";
const LEFT = "\u001b[D";

const tick = () => new Promise((resolve) => setTimeout(resolve, 25));

async function type(stdin: { write: (data: string) => void }, ...keys: string[]) {
  for (const key of keys) {
    stdin.write(key);
    await tick();
  }
}

describe("AddEntry", () => {
  let cleanup: (() => void) | undefined;

  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
  });

  it("preserves imported password notes when editing", async () => {
    const onSave = vi.fn();
    const initial = {
      type: "password" as const,
      name: "Login",
      username: "user",
      password: "secret",
      url: "",
      notes: "first\nsecond",
    };
    const { stdin, unmount } = render(
      <AddEntry initial={initial} onCancel={vi.fn()} onSave={onSave} />,
    );
    cleanup = unmount;
    await tick();
    await type(stdin, CTRL_S);
    expect(onSave).toHaveBeenCalledWith(initial);
  });

  it("requires a name before saving", async () => {
    const onSave = vi.fn();
    const { stdin, lastFrame, unmount } = render(<AddEntry onCancel={vi.fn()} onSave={onSave} />);
    cleanup = unmount;
    await tick();

    await type(stdin, CTRL_S);
    expect(lastFrame()).toContain("Name is required");
    expect(onSave).not.toHaveBeenCalled();
  });

  it("submits once while pending and keeps a failed draft for retry", async () => {
    let failSave!: (error: Error) => void;
    const pending = new Promise<void>((_resolve, reject) => {
      failSave = reject;
    });
    const onSave = vi.fn(() => pending);
    const onCancel = vi.fn();
    const { stdin, lastFrame, unmount } = render(
      <AddEntry
        initial={{ type: "note", name: "Draft", body: "Keep me" }}
        {...{ onSave, onCancel }}
      />,
    );
    cleanup = unmount;
    await tick();
    stdin.write(CTRL_S);
    stdin.write(CTRL_S);
    await type(stdin, "\u001b");
    expect(onSave).toHaveBeenCalledOnce();
    expect(onCancel).not.toHaveBeenCalled();
    expect(lastFrame()).toContain("Saving…");

    failSave(new Error("Could not save"));
    await vi.waitFor(() => expect(lastFrame()).toContain("Could not save"));
    expect(lastFrame()).toContain("Keep me");
    expect(lastFrame()).toContain("[ Save ]");
  });

  it("Ctrl+G fills a generated password that saves with the entry", async () => {
    const onSave = vi.fn<(fields: EntryFields) => void>();
    const { stdin, lastFrame, unmount } = render(<AddEntry onCancel={vi.fn()} onSave={onSave} />);
    cleanup = unmount;
    await tick();

    // type → name
    await type(stdin, TAB, "m", "a", "i", "l");
    await type(stdin, CTRL_G);
    expect(lastFrame()).toContain("•".repeat(20));

    await type(stdin, CTRL_S);
    expect(onSave).toHaveBeenCalledTimes(1);
    const saved = onSave.mock.calls[0][0];
    expect(saved).toMatchObject({ type: "password", name: "mail" });
    expect(saved.type === "password" && saved.password).toHaveLength(20);
    expect(saved).not.toHaveProperty("tags");
  });

  it("offers a tags field on every entry type", async () => {
    const { stdin, lastFrame, unmount } = render(<AddEntry onCancel={vi.fn()} onSave={vi.fn()} />);
    cleanup = unmount;
    await tick();

    expect(lastFrame()).toContain("tags");
    await type(stdin, RIGHT);
    expect(lastFrame()).toContain("api key");
    expect(lastFrame()).toContain("tags");
    await type(stdin, RIGHT);
    expect(lastFrame()).toContain("note");
    expect(lastFrame()).toContain("tags");
    await type(stdin, RIGHT);
    expect(lastFrame()).toContain("bookmarks");
    expect(lastFrame()).toContain("tags");
  });

  it("saves comma-separated tags trimmed, lowercased, and de-duplicated", async () => {
    const onSave = vi.fn<(fields: EntryFields) => void>();
    const { stdin, unmount } = render(<AddEntry onCancel={vi.fn()} onSave={onSave} />);
    cleanup = unmount;
    await tick();

    // type → name, skip username, password, then length, charset, url, totp, notes, tags
    await type(stdin, TAB, "m", "a", "i", "l", TAB, TAB, "s", "e", "c", "r", "e", "t");
    await type(stdin, TAB, TAB, TAB, TAB, TAB, TAB, " Work, Banking, work, , ");
    await type(stdin, CTRL_S);
    expect(onSave).toHaveBeenCalledWith({
      type: "password",
      name: "mail",
      username: "",
      password: "secret",
      url: "",
      tags: ["work", "banking"],
    });
  });

  it("rejects an invalid TOTP secret on save", async () => {
    const onSave = vi.fn<(fields: EntryFields) => void>();
    const { stdin, lastFrame, unmount } = render(<AddEntry onCancel={vi.fn()} onSave={onSave} />);
    cleanup = unmount;
    await tick();

    await type(stdin, TAB, "m", TAB, TAB, "s", TAB, TAB, TAB);
    expect(lastFrame()).not.toContain("authenticator app");
    await type(stdin, TAB);
    expect(lastFrame()).toContain("authenticator app on your phone");
    await type(stdin, "n", "o", "!", CTRL_S);
    expect(onSave).not.toHaveBeenCalled();
    expect(lastFrame()).toContain("TOTP must be a base32 secret");

    await type(stdin, "\u007f", "\u007f", "\u007f", "J", "B", "S", "W", "Y", "3", "D", "P", CTRL_S);
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ totp: "JBSWY3DP" }));
  });

  it("keeps stored tags when an edit is saved unchanged", async () => {
    const onSave = vi.fn<(fields: EntryFields) => void>();
    const { stdin, lastFrame, unmount } = render(
      <AddEntry
        initial={{ type: "apiKey", name: "k", key: "secret", url: "", tags: ["work", "banking"] }}
        onCancel={vi.fn()}
        onSave={onSave}
      />,
    );
    cleanup = unmount;
    await tick();
    expect(lastFrame()).toContain("work, banking");

    await type(stdin, CTRL_S);
    expect(onSave).toHaveBeenCalledWith({
      type: "apiKey",
      name: "k",
      key: "secret",
      url: "",
      tags: ["work", "banking"],
    });
  });

  it("edits Agent Broker limits and rejects a bad method (TIM-177)", async () => {
    const onSave = vi.fn<(fields: EntryFields) => void>();
    const { stdin, lastFrame, unmount } = render(
      <AddEntry
        initial={{
          type: "apiKey",
          name: "k",
          key: "secret",
          url: "api.github.com",
          tags: ["agent"],
          agentPaths: ["/user"],
          agentReturns: ["access_token"],
        }}
        onCancel={vi.fn()}
        onSave={onSave}
      />,
    );
    cleanup = unmount;
    await tick();
    expect(lastFrame()).toMatch(/paths +\/user/);
    expect(lastFrame()).toMatch(/returns +access_token/);

    // name → key → url → expires → tags → methods
    await type(stdin, TAB, TAB, TAB, TAB, TAB);
    expect(lastFrame()).toContain("Agent Broker limits");
    await type(stdin, "g", "e", "t", " ", "x", CTRL_S);
    expect(lastFrame()).toContain("Unknown method X");
    expect(onSave).not.toHaveBeenCalled();
    await type(stdin, "\u007f", "\u007f", CTRL_S);
    expect(onSave).toHaveBeenCalledWith({
      type: "apiKey",
      name: "k",
      key: "secret",
      url: "api.github.com",
      tags: ["agent"],
      agentMethods: ["GET"],
      agentPaths: ["/user"],
      agentReturns: ["access_token"],
    });
  });

  it("sets an optional expiry date on an API key and rejects a bad one (TIM-182)", async () => {
    const onSave = vi.fn<(fields: EntryFields) => void>();
    const { stdin, lastFrame, unmount } = render(
      <AddEntry
        initial={{ type: "apiKey", name: "k", key: "secret", url: "x.io" }}
        onCancel={vi.fn()}
        onSave={onSave}
      />,
    );
    cleanup = unmount;
    await tick();
    // name → key → url → expires
    await type(stdin, TAB, TAB, TAB);
    expect(lastFrame()).toContain("Home warns 14 days ahead");
    await type(stdin, ..."2027-02-30", CTRL_S);
    expect(lastFrame()).toContain("Expires must be a date");
    expect(onSave).not.toHaveBeenCalled();
    await type(stdin, "\u007f", "\u007f", "2", "8", CTRL_S);
    expect(onSave).toHaveBeenCalledWith({
      type: "apiKey",
      name: "k",
      key: "secret",
      url: "x.io",
      expiresAt: "2027-02-28",
    });
  });

  it("refuses a reply field that isn't a dotted path (TIM-181)", async () => {
    const onSave = vi.fn<(fields: EntryFields) => void>();
    const { stdin, lastFrame, unmount } = render(
      <AddEntry
        initial={{ type: "apiKey", name: "k", key: "secret", url: "x.io", agentReturns: ["a..b"] }}
        onCancel={vi.fn()}
        onSave={onSave}
      />,
    );
    cleanup = unmount;
    await tick();
    await type(stdin, CTRL_S);
    expect(lastFrame()).toContain("must be a dotted path");
    expect(onSave).not.toHaveBeenCalled();
  });

  it("drops tags when the field is cleared", async () => {
    const onSave = vi.fn<(fields: EntryFields) => void>();
    const { stdin, unmount } = render(
      <AddEntry
        initial={{ type: "note", name: "n", body: "b", tags: ["work"] }}
        onCancel={vi.fn()}
        onSave={onSave}
      />,
    );
    cleanup = unmount;
    await tick();

    // name → body → tags, then delete the prefilled tag.
    await type(stdin, TAB, TAB, ...Array<string>(4).fill("\u007f"), CTRL_S);
    expect(onSave).toHaveBeenCalledWith({ type: "note", name: "n", body: "b" });
  });

  it("locks the type when editing", async () => {
    const { lastFrame, unmount } = render(
      <AddEntry
        title="Edit entry."
        initial={{ type: "note", name: "n", body: "b" }}
        onCancel={vi.fn()}
        onSave={vi.fn()}
      />,
    );
    cleanup = unmount;
    await tick();
    expect(lastFrame()).toContain("Edit entry");
    expect(lastFrame()).not.toContain("◂");
  });

  it("creates a bookmark with a site and one link per line", async () => {
    const onSave = vi.fn<(fields: EntryFields) => void>();
    const { stdin, lastFrame, unmount } = render(<AddEntry onCancel={vi.fn()} onSave={onSave} />);
    cleanup = unmount;
    await tick();

    // password → api key → note → bookmarks
    await type(stdin, RIGHT, RIGHT, RIGHT);
    expect(lastFrame()).toContain("bookmarks");

    await type(stdin, TAB, "t", "t", TAB);
    expect(lastFrame()).toContain("TikTok");
    await type(stdin, RIGHT);
    expect(lastFrame()).toContain("Instagram");

    await type(stdin, TAB, "@", "a", ENTER, "b", ENTER, CTRL_S);
    expect(onSave).toHaveBeenCalledWith({
      type: "bookmark",
      name: "tt",
      site: "instagram",
      links: ["@a", "b"],
    });
  });

  it("picks a vault custom site, then saves a new typed template", async () => {
    const onSave = vi.fn<(fields: EntryFields) => void>();
    const { stdin, lastFrame, unmount } = render(
      <AddEntry
        initial={{ type: "bookmark", name: "b", site: "bluesky", links: ["a"] }}
        templates={["https://mastodon.social/@{u}"]}
        onCancel={vi.fn()}
        onSave={onSave}
      />,
    );
    cleanup = unmount;
    await tick();

    await type(stdin, TAB, RIGHT);
    expect(lastFrame()).toContain("mastodon.social");
    expect(lastFrame()).toContain("@{u}");
    await type(stdin, CTRL_S);
    expect(onSave).toHaveBeenLastCalledWith({
      type: "bookmark",
      name: "b",
      site: "other",
      template: "https://mastodon.social/@{u}",
      links: ["a"],
    });
  });

  it("rejects a custom template without {u}", async () => {
    const onSave = vi.fn();
    const { stdin, lastFrame, unmount } = render(
      <AddEntry
        initial={{ type: "bookmark", name: "b", site: "other", links: ["a"] }}
        onCancel={vi.fn()}
        onSave={onSave}
      />,
    );
    cleanup = unmount;
    await tick();
    // name → site → template
    await type(stdin, TAB, TAB, "https://ex.com/", CTRL_S);
    expect(lastFrame()).toContain("Template must be");
    expect(onSave).not.toHaveBeenCalled();
    await type(stdin, "{u}", CTRL_S);
    expect(onSave).toHaveBeenCalledWith({
      type: "bookmark",
      name: "b",
      site: "other",
      template: "https://ex.com/{u}",
      links: ["a"],
    });
  });

  it("edits a note body in the middle and ↑ on the first line returns to name", async () => {
    const onSave = vi.fn<(fields: EntryFields) => void>();
    const { stdin, lastFrame, unmount } = render(
      <AddEntry
        initial={{ type: "note", name: "n", body: "line1\nline2" }}
        onCancel={vi.fn()}
        onSave={onSave}
      />,
    );
    cleanup = unmount;
    await tick();

    // name → body; cursor starts at the end of the body
    await type(stdin, TAB, UP, LEFT, "!");
    expect(lastFrame()).toContain("line!1");
    await type(stdin, UP, "x", CTRL_S);
    expect(onSave).toHaveBeenCalledWith({ type: "note", name: "nx", body: "line!1\nline2" });
  });

  it("requires at least one bookmark link", async () => {
    const onSave = vi.fn();
    const { stdin, lastFrame, unmount } = render(
      <AddEntry
        initial={{ type: "bookmark", name: "x", site: "x", links: [] }}
        onCancel={vi.fn()}
        onSave={onSave}
      />,
    );
    cleanup = unmount;
    await tick();
    await type(stdin, CTRL_S);
    expect(lastFrame()).toContain("Add at least one link");
    expect(onSave).not.toHaveBeenCalled();
  });

  it("scrolls a long link list inside the screen instead of squeezing rows", async () => {
    const links = Array.from({ length: 40 }, (_, i) => `user${i + 1}`);
    const app = renderInTerminal(
      <AddEntry
        title="Edit entry."
        initial={{ type: "bookmark", name: "many", site: "tiktok", links }}
        onCancel={vi.fn()}
        onSave={vi.fn()}
      />,
      100,
      20,
    );
    cleanup = app.unmount;
    await tick();

    // name → site → links; the cursor starts on the last link, so the view shows the tail.
    await type(app.stdin, TAB, TAB);
    let lines = app.frame().split("\n");
    expect(lines).toHaveLength(20);
    // Every field row and the footer stay on screen.
    expect(app.frame()).toContain("name");
    expect(app.frame()).toContain("site");
    expect(app.frame()).toContain("user40");
    expect(app.frame()).not.toContain("user20\n");
    expect(lines.at(-1)).toContain("Ctrl+S save");

    // Going up scrolls only once the cursor reaches the top of the view.
    const top = lines.findIndex((line) => line.includes("links"));
    const firstShown = lines[top].trim().split(/\s+/).at(-1);
    await type(app.stdin, UP);
    expect(app.frame().split("\n")[top]).toContain(firstShown);

    await type(app.stdin, ...Array<string>(39).fill(UP));
    lines = app.frame().split("\n");
    expect(lines[top]).toContain("user1");
    expect(app.frame()).not.toContain("user40");
    expect(lines).toHaveLength(20);
  });
});
