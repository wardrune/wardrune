---
status: todo
priority: 2
---
# agentSetup test fails on a Mac

Why: "falls back to this node, its loader flags and the script path" in `src/agentSetup.test.ts` expects `/var/...` but gets `/private/var/...`, because macOS temp folders are behind a symlink. CI runs on Linux and passes, so `npm run ci` fails only locally.
What: resolve the temp folder with `realpathSync` in the test.
Done when: `npm test` passes on macOS and Linux.
