---
description: Before a break, write down exactly where to resume
---
1. Look at `git status`, `git diff --stat`, and the task in progress.
2. Update `plan/PROGRESS.md` → section **Handoff** (replace the old one) with:
   - The task id and how far along it is (%)
   - What is done, and what is half-done (file names)
   - Any command that was running or failing, with its error
   - **Next prompt:** a ready-to-paste prompt in a fenced block that starts the next session at the exact next step, naming the files to read first.
3. If the work is in a good state and the check script passes, offer to run `/checkpoint`. Otherwise leave it uncommitted and say so.
