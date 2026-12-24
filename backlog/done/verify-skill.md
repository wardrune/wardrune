---
status: done
priority: 1
---
# Verify skill

Why: agents had no shared way to try a change in the real app, so many iPhone changes shipped without being seen in the Simulator.
What: `.claude/skills/verify` with a terminal driver on a throwaway vault and a temporary seed for the Simulator. It is a guide for checking one change by hand, not the end-to-end suite the roadmap rules out.
Done when: following it adds an entry in the terminal app, finds it after a restart, and shows sample entries on the iPhone.
