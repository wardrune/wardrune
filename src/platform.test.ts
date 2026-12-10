import { expect, it } from "vitest";
import { unavailableHere } from "./platform.js";

it("labels features that can't run on this OS", () => {
  expect(unavailableHere(["darwin"], "darwin")).toBeUndefined();
  expect(unavailableHere(["darwin"], "linux")).toBe("macOS only");
  expect(unavailableHere(["darwin"], "win32")).toBe("macOS only");
  expect(unavailableHere(["darwin", "linux"], "linux")).toBeUndefined();
  expect(unavailableHere(["darwin", "linux"], "win32")).toBe("not on Windows");
});
