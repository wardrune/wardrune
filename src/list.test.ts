import { describe, expect, it } from "vitest";
import type { VaultEntry } from "./types.js";
import {
  filterEntries,
  listedEntries,
  listStatus,
  nextType,
  sortPinnedFirst,
  visibleWindow,
  windowSize,
} from "./ui/list.js";

function entry(
  partial: Pick<VaultEntry, "id" | "name" | "type"> & Partial<VaultEntry>,
): VaultEntry {
  if (partial.type === "password") {
    return {
      type: "password",
      id: partial.id,
      name: partial.name,
      username: partial.username ?? "",
      password: partial.password ?? "x",
      url: partial.url ?? "",
      createdAt: partial.createdAt ?? "2020-01-01T00:00:00.000Z",
      ...(partial.pinned ? { pinned: true } : {}),
    };
  }
  if (partial.type === "apiKey") {
    return {
      type: "apiKey",
      id: partial.id,
      name: partial.name,
      key: partial.key ?? "k",
      url: partial.url ?? "",
      createdAt: partial.createdAt ?? "2020-01-01T00:00:00.000Z",
      ...(partial.pinned ? { pinned: true } : {}),
    };
  }
  if (partial.type === "bookmark") {
    return {
      type: "bookmark",
      id: partial.id,
      name: partial.name,
      site: partial.site ?? "tiktok",
      links: partial.links ?? [],
      createdAt: partial.createdAt ?? "2020-01-01T00:00:00.000Z",
      ...(partial.pinned ? { pinned: true } : {}),
    };
  }
  return {
    type: "note",
    id: partial.id,
    name: partial.name,
    body: partial.body ?? "body",
    createdAt: partial.createdAt ?? "2020-01-01T00:00:00.000Z",
    ...(partial.pinned ? { pinned: true } : {}),
  };
}

const sample: VaultEntry[] = [
  entry({ id: "1", name: "GitHub", type: "password" }),
  entry({ id: "2", name: "OpenAI", type: "apiKey" }),
  entry({ id: "3", name: "Shopping", type: "note" }),
  entry({ id: "4", name: "gitlab", type: "password" }),
];

describe("filterEntries", () => {
  it("returns all entries when query is empty or whitespace", () => {
    expect(filterEntries(sample, "")).toEqual(sample);
    expect(filterEntries(sample, "  ")).toEqual(sample);
  });

  it("matches name case-insensitively", () => {
    expect(filterEntries(sample, "git").map((e) => e.id)).toEqual(["1", "4"]);
  });

  it("matches type label", () => {
    expect(filterEntries(sample, "api").map((e) => e.id)).toEqual(["2"]);
    expect(filterEntries(sample, "note").map((e) => e.id)).toEqual(["3"]);
  });

  it("matches username, url, and note body — not secrets", () => {
    const rich: VaultEntry[] = [
      entry({
        id: "1",
        name: "Work",
        type: "password",
        username: "alice@corp",
        password: "s3cret",
        url: "https://intranet.example",
      }),
      entry({
        id: "2",
        name: "API",
        type: "apiKey",
        key: "sk-live-hidden",
        url: "https://api.example",
      }),
      entry({
        id: "3",
        name: "Ideas",
        type: "note",
        body: "buy milk tomorrow",
      }),
    ];
    expect(filterEntries(rich, "alice").map((e) => e.id)).toEqual(["1"]);
    expect(filterEntries(rich, "intranet").map((e) => e.id)).toEqual(["1"]);
    expect(filterEntries(rich, "api.example").map((e) => e.id)).toEqual(["2"]);
    expect(filterEntries(rich, "milk").map((e) => e.id)).toEqual(["3"]);
    expect(filterEntries(rich, "s3cret")).toEqual([]);
    expect(filterEntries(rich, "sk-live")).toEqual([]);
  });
});

describe("sortPinnedFirst", () => {
  it("keeps original order when nothing is pinned", () => {
    expect(sortPinnedFirst(sample).map((e) => e.id)).toEqual(["1", "2", "3", "4"]);
  });

  it("lifts pinned rows without shuffling the rest", () => {
    const mixed: VaultEntry[] = [
      entry({ id: "1", name: "GitHub", type: "password" }),
      entry({ id: "2", name: "OpenAI", type: "apiKey", pinned: true }),
      entry({ id: "3", name: "Shopping", type: "note" }),
      entry({ id: "4", name: "gitlab", type: "password", pinned: true }),
    ];
    expect(sortPinnedFirst(mixed).map((e) => e.id)).toEqual(["2", "4", "1", "3"]);
  });
});

describe("listedEntries", () => {
  it("filters then pins matches at the top", () => {
    const mixed: VaultEntry[] = [
      entry({ id: "1", name: "GitHub", type: "password" }),
      entry({ id: "2", name: "OpenAI", type: "apiKey", pinned: true }),
      entry({ id: "3", name: "Shopping", type: "note" }),
      entry({ id: "4", name: "gitlab", type: "password", pinned: true }),
    ];
    expect(listedEntries(mixed, "git").map((e) => e.id)).toEqual(["4", "1"]);
    expect(listedEntries(mixed, "").map((e) => e.id)).toEqual(["4", "2", "1", "3"]);
  });

  it("keeps only the chosen type, still filtered and pinned first", () => {
    const mixed: VaultEntry[] = [
      entry({ id: "1", name: "GitHub", type: "password" }),
      entry({ id: "2", name: "OpenAI", type: "apiKey" }),
      entry({ id: "3", name: "rapid notes", type: "note" }),
      entry({ id: "4", name: "Anthropic", type: "apiKey", pinned: true }),
    ];
    expect(listedEntries(mixed, "", "apiKey").map((e) => e.id)).toEqual(["4", "2"]);
    expect(listedEntries(mixed, "open", "apiKey").map((e) => e.id)).toEqual(["2"]);
    expect(listedEntries(mixed, "", "bookmark")).toEqual([]);
  });

  it("sorts A–Z ignoring case, numbers naturally", () => {
    const names = ["zeta", "Alpha", "beta", "Site 10", "Site 2"];
    const listed = listedEntries(
      names.map((name, i) => entry({ id: String(i), name, type: "note" })),
      "",
    );
    expect(listed.map((e) => e.name)).toEqual(["Alpha", "beta", "Site 2", "Site 10", "zeta"]);
  });
});

describe("nextType", () => {
  it("steps all → pass → api → note → link → all", () => {
    expect(nextType(null)).toBe("password");
    expect(nextType("password")).toBe("apiKey");
    expect(nextType("apiKey")).toBe("note");
    expect(nextType("note")).toBe("bookmark");
    expect(nextType("bookmark")).toBeNull();
  });
});

describe("windowSize", () => {
  it("falls back when rows are missing", () => {
    expect(windowSize(undefined)).toBe(10);
    expect(windowSize(0)).toBe(10);
  });

  it("clamps between 5 and 20 using LIST_CHROME_ROWS", () => {
    expect(windowSize(10)).toBe(5);
    expect(windowSize(12)).toBe(5);
    expect(windowSize(17)).toBe(10);
    expect(windowSize(40)).toBe(20);
  });
});

describe("visibleWindow", () => {
  it("handles empty lists", () => {
    expect(visibleWindow(0, 0, 10)).toEqual({ start: 0, end: 0 });
  });

  it("returns the full range when total fits", () => {
    expect(visibleWindow(4, 1, 10)).toEqual({ start: 0, end: 4 });
  });

  it("keeps the selection inside the window", () => {
    expect(visibleWindow(20, 0, 5)).toEqual({ start: 0, end: 5 });
    expect(visibleWindow(20, 19, 5)).toEqual({ start: 15, end: 20 });
    expect(visibleWindow(20, 10, 5)).toEqual({ start: 8, end: 13 });
  });
});

describe("listStatus", () => {
  it("reports empty vaults", () => {
    expect(listStatus(0, 0, 0, 0)).toBe("0 entries");
  });

  it("shows position when everything fits", () => {
    expect(listStatus(2, 4, 0, 4)).toBe("3/4");
  });

  it("shows range and scroll cues when clipped", () => {
    expect(listStatus(5, 20, 3, 8)).toBe("↑ 4–8 of 20 ↓");
    expect(listStatus(0, 20, 0, 5)).toBe("1–5 of 20 ↓");
    expect(listStatus(19, 20, 15, 20)).toBe("↑ 16–20 of 20");
  });
});
