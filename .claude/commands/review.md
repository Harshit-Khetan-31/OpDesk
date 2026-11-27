---
description: Review the current changes with the reviewer agent (and design-critic for UI)
---
1. Run `git status` and `git diff --stat`.
2. Ask the `reviewer` agent to review the full diff.
3. If any file in `frontend/src/` changed, also ask the `design-critic` agent to review those files.
4. If auth, RLS, the AI module, or billing changed, also ask the `security-reviewer` agent.
5. Merge the findings into one list: **Blockers**, **Should fix**, **Nice to have**. Ask the user which ones to fix now.
