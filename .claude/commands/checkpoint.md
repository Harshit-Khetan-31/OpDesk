---
description: Run checks, update the plan, and commit the current task
argument-hint: [task id] [short message]
---
Arguments: $ARGUMENTS

1. Run the check script: on Windows `powershell -ExecutionPolicy Bypass -File scripts/check.ps1`, otherwise `bash scripts/check.sh`.
   **If it fails, stop.** Show the failure, don't commit, and offer to fix it.
2. In `plan/TASKS.md`, tick `[x]` the task(s) whose acceptance criteria are actually met. Don't tick partly-done tasks; add a note instead.
3. Update `plan/PROGRESS.md`:
   - "Last updated" date/time
   - Move the task to **Done** with one line of proof (test count, query result, page checked)
   - Set **Next** to the next unticked task id
   - **Known issues**: anything broken or skipped
4. Append to `plan/AI-LOG.md`: date, task id, what Claude did, which files changed, and how it was verified.
5. If a bug was fixed during this task, add one line to `plan/LESSONS.md`: `- <symptom> → <cause> → <fix/rule>`.
6. Stage and commit on the **current branch**: `git add -A` then `git commit -m "<type>(<area>): <task id> <summary>"` (types: feat, fix, db, ui, test, docs, chore).
   Never push. Never amend old commits.
7. Reply with the commit hash and the next task id.
