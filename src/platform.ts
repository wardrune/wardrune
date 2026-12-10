/** Why a feature is off on this OS ("macOS only", "not on Windows"), or undefined when it works here. */
export function unavailableHere(
  platforms: NodeJS.Platform[],
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  if (platforms.includes(platform)) return undefined;
  return platforms.length === 1 && platforms[0] === "darwin" ? "macOS only" : "not on Windows";
}
