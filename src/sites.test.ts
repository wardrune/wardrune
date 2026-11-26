import { describe, expect, it } from "vitest";
import { asWebUrl, cycleSite, guessSite, handleOf, linesToLinks, linkUrl } from "./sites.js";

describe("sites", () => {
  it("fills the site template from a handle, stripping a leading @", () => {
    expect(linkUrl("tiktok", "@someone")).toBe("https://www.tiktok.com/@someone");
    expect(linkUrl("tiktok", "someone")).toBe("https://www.tiktok.com/@someone");
    expect(linkUrl("instagram", " @cat.pics ")).toBe("https://www.instagram.com/cat.pics");
    expect(linkUrl("reddit", "u")).toBe("https://www.reddit.com/user/u");
  });

  it("encodes handles so they cannot change the URL path or host", () => {
    expect(linkUrl("x", "a/b?c")).toBe("https://x.com/a%2Fb%3Fc");
  });

  it("passes full http(s) URLs through on any site", () => {
    expect(linkUrl("tiktok", "https://example.com/p")).toBe("https://example.com/p");
    expect(linkUrl("other", "http://example.com")).toBe("http://example.com/");
  });

  it("returns null for handles on other and for non-web schemes", () => {
    expect(linkUrl("other", "@someone")).toBeNull();
    expect(linkUrl("tiktok", "")).toBeNull();
    expect(asWebUrl("javascript:alert(1)")).toBeNull();
    expect(asWebUrl("file:///etc/passwd")).toBeNull();
  });

  it("shows URLs as-is and handles without @", () => {
    expect(handleOf("@a")).toBe("a");
    expect(handleOf("https://x.com/a")).toBe("https://x.com/a");
  });

  it("guesses the site from an entry name", () => {
    expect(guessSite("TikTok follows")).toBe("tiktok");
    expect(guessSite("Instagram")).toBe("instagram");
    expect(guessSite("X accounts")).toBe("x");
    expect(guessSite("twitter")).toBe("x");
    expect(guessSite("boxing")).toBe("other");
  });

  it("splits text into trimmed non-empty lines", () => {
    expect(linesToLinks(" @a \n\n b\r\n")).toEqual(["@a", "b"]);
  });

  it("cycles sites in both directions", () => {
    expect(cycleSite("tiktok", -1)).toBe("other");
    expect(cycleSite("other", 1)).toBe("tiktok");
  });
});
