import { expect, it, vi } from "vitest";
import { sendToIPhone } from "../qrHelper.js";
import { renderInTerminal } from "./fakeTerminal.js";
import { EntryDetail } from "./EntryDetail.js";
import { SendToIPhone } from "./SendToIPhone.js";

vi.mock(import("../qrHelper.js"), () => ({ sendToIPhone: vi.fn() }));

const entry = {
  id: "test",
  createdAt: "",
  type: "password" as const,
  name: "test account",
  username: "fake-username",
  password: "fake-password",
  url: "",
};

it("keeps the Send and Lock buttons readable at 80 columns", async () => {
  const onSend = vi.fn();
  const app = renderInTerminal(
    <EntryDetail
      entry={entry}
      onBack={vi.fn()}
      onDelete={vi.fn()}
      onEdit={vi.fn()}
      onTogglePin={vi.fn()}
      onLock={vi.fn()}
      onSend={onSend}
    />,
    80,
    24,
  );
  try {
    await vi.waitFor(() => expect(app.frame()).toContain("[ Send to iPhone ]"));
    expect(app.frame()).toContain("[ Lock ]");
    app.stdin.write("s");
    await vi.waitFor(() => expect(onSend).toHaveBeenCalledOnce());
  } finally {
    app.unmount();
  }
});

it("starts the transfer with a masked screen and cancels it on unmount", async () => {
  vi.mocked(sendToIPhone).mockImplementation((_, _code, signal, onDisplay) => {
    onDisplay();
    return new Promise((resolve) => signal.addEventListener("abort", () => resolve("closed")));
  });

  const app = renderInTerminal(
    <SendToIPhone entry={entry} onBack={vi.fn()} onLock={vi.fn()} />,
    100,
    30,
  );
  try {
    await vi.waitFor(() => expect(app.frame()).toContain("eight-digit code"));
    app.stdin.write("01234567");
    await vi.waitFor(() => expect(app.frame()).toContain("[ Show QR ]"));
    expect(app.frame()).not.toContain("01234567");
    app.stdin.write("\r");
    await vi.waitFor(() => expect(app.frame()).toContain("tap Scan QR"));
    expect(app.frame()).not.toContain(entry.password);
    expect(app.frame()).not.toContain(entry.username);
  } finally {
    app.unmount();
  }

  const [[sent, code, signal]] = vi.mocked(sendToIPhone).mock.calls;
  expect(sent).toBe(entry);
  expect(code).toBe("01234567");
  expect(signal.aborted).toBe(true);
});

it("rejects a bookmark with too many links before asking for the code", async () => {
  const bookmark = {
    id: "b",
    createdAt: "",
    type: "bookmark" as const,
    name: "many",
    site: "github" as const,
    links: Array.from({ length: 30 }, (_, i) => `user${i}`),
  };
  const app = renderInTerminal(
    <SendToIPhone entry={bookmark} onBack={vi.fn()} onLock={vi.fn()} />,
    100,
    30,
  );
  try {
    await vi.waitFor(() => expect(app.frame()).toContain("too many links"));
    expect(app.frame()).not.toContain("eight-digit code");
    expect(sendToIPhone).not.toHaveBeenCalledWith(
      bookmark,
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.anything(),
    );
  } finally {
    app.unmount();
  }
});

it("sends every entry in one transfer for Send all", async () => {
  vi.mocked(sendToIPhone).mockResolvedValue("received");
  const both = [entry, { ...entry, id: "second", name: "second account" }];
  const app = renderInTerminal(
    <SendToIPhone entry={both} onBack={vi.fn()} onLock={vi.fn()} />,
    80,
    24,
  );
  try {
    await vi.waitFor(() => expect(app.frame()).toContain("Sends 2 entries"));
    app.stdin.write("12345678");
    await vi.waitFor(() => expect(app.frame()).toContain("Show QR"));
    app.stdin.write("\r");
    await vi.waitFor(() => expect(app.frame()).toContain("save them"));
    expect(vi.mocked(sendToIPhone).mock.calls.at(-1)?.[0]).toBe(both);
  } finally {
    app.unmount();
  }
});

it("refuses Send all with nothing to send", async () => {
  const app = renderInTerminal(
    <SendToIPhone entry={[]} onBack={vi.fn()} onLock={vi.fn()} />,
    80,
    24,
  );
  try {
    await vi.waitFor(() => expect(app.frame()).toContain("no passwords or bookmarks to send"));
  } finally {
    app.unmount();
  }
});
