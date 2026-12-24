---
name: verify
description: Check a Wardrune change in the real app, using a throwaway vault in the terminal and sample entries in the iPhone Simulator. Use after changing anything under src/ or apple/, before saying it works or opening a PR, and when asked to verify, try or test the app.
---

# Verify Wardrune

Run the checks, then use the part of the app the change touches. Report what you saw, and name what you could not check.

## Never touch real data

- The real vault is in `~/.wardrune`. Always set `WARDRUNE_HOME` to a temp folder; `tui.sh` does this.
- Don't run `browser install`, `browser uninstall` or `agent setup`: they change the user's real browser and agent settings, even with a temp vault.
- `leak-scan` reads the user's real agent transcripts. Leave it to its tests.
- Copying replaces the user's clipboard. Copy only when the change is about copying.
- Use made-up values only. Never type a real password.

## 1. Checks

Run these at the same time:

- `npm run typecheck`
- `npm test`
- `npm run lint`. In `.claude/worktrees/` it fails with "paths were provided but ignored", so use `npx biome check src docs extension` there.
- `swift test --package-path apple`, if `apple/` or the transfer format changed

## 2. Terminal app

`npm run build` first: the driver runs `dist/`, not `src/`.

```bash
T=.claude/skills/verify/tui.sh
$T start
$T keys 'demo-master-pass-1' $'\r' 'demo-master-pass-1' $'\r'      # create the vault
$T keys a $'\t' 'Example login' $'\t' 'demo-user' $'\t' 'not-a-real-secret' $'\x13'
$T show
$T stop
```

- Keys: Enter `$'\r'`, Tab `$'\t'`, Esc `$'\x1b'`, Ctrl+S `$'\x13'`, up `$'\x1b[A'`, down `$'\x1b[B'`. Each screen lists its own keys at the bottom.
- `show` after each step that matters. Arrows and borders come out garbled; the words are right. For a layout or color change, also ask the user to look at it.
- Go through the changed flow, then one way it can fail (wrong password, empty field, Esc halfway).
- If the change saves anything: quit with `q`, `$T restart`, unlock, and check it is still there. `grep` the temp `vault.json` for the made-up secret; it must not appear.
- Always finish with `$T stop`, which deletes the temp vault.

## 3. iPhone app

Only when `apple/` changed. Build the **Wardrune iPhone** scheme for a simulator, launch it and tap **Unlock**; no passcode is needed.

The Simulator has no camera, so it can't receive an entry. To see the list, search, detail or bookmark screens, add sample entries for one build:

```bash
git apply .claude/skills/verify/iphone-seed.patch
# build, launch, check
git apply -R .claude/skills/verify/iphone-seed.patch
git diff --stat apple        # only your own change may be left
```

- Never commit the seed. If the patch no longer applies, make the same edit by hand in `VaultStore.load` and update the patch.
- Samples show only while the app has no saved vault. Pinning or removing one saves the vault; to start over, uninstall the app from the simulator.
- These need a real iPhone and the steps in `docs/iphone.md`: scanning a QR, the Mac to iPhone transfer, Face ID and AutoFill. Say they were not checked.
