---
description: Orient at the start of a session and propose the next task
---
1. Read `plan/PROGRESS.md`, `plan/TASKS.md` and `plan/LESSONS.md` (the session hook already printed some of this).
2. Run `git status` and confirm whether there is uncommitted work. If there is, say what it looks like and ask whether to finish it or commit it first.
3. Find the first unchecked task in `plan/TASKS.md` whose dependencies (`needs:`) are all checked.
4. Reply with, in this order:
   - **Where we are:** 2 lines.
   - **Next task:** its id, title and acceptance criteria (copy them from TASKS.md).
   - **What I will touch:** the files/folders.
   - **Anything you need to do first** (e.g. "start Docker", "add ANTHROPIC_API_KEY to secrets/.env").
5. Wait. Do not start coding until the user says go or runs `/task <id>`.
