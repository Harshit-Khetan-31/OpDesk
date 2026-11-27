---
description: Do one task from plan/TASKS.md end to end
argument-hint: <task id, e.g. T2.6>
---
Task id: $ARGUMENTS

1. Read `prompts/$ARGUMENTS.md` and the task's entry in `plan/TASKS.md`. If either is missing, stop and say so.
2. Check that every `needs:` dependency is ticked. If not, stop and name what is missing.
3. Read every file listed under "Read first" in the prompt. Follow the `verify-before-use` skill for any API, column, route or package you will use.
4. If the task changes the API, update `contracts/API.md` and `contracts/examples/` **first**.
5. Make a short plan (3–8 bullets) and show it. If the task is large, tell the user, then continue.
6. Implement. Keep to the task's scope.
7. Prove it works: run the tests/queries/page named in the acceptance criteria and show the real output. For UI tasks, open the page at 1440px and 390px wide in light and dark mode, then ask the `design-critic` agent to review.
8. Update `docs/DBMS-COVERAGE.md` / `docs/DATA-MODEL.md` if relevant.
9. Finish with a summary: what changed, the proof, anything left over. Then suggest `/checkpoint`.
