# AI log

What Claude did, per task, so the student can explain every part in the viva. `/checkpoint` appends here.

| Date | Task | What was done | Files | How it was verified |
|---|---|---|---|---|
| 2026-11-28 | scaffold | Created the repo structure, rules, plan, prompts, contract draft, data model, design tokens, hooks | all | check script passed; hooks tested with sample inputs |
| 2026-11-29 | T0.1 | Read all project docs, ran the check script, recorded tool versions, helped install native PostgreSQL 17 on D:, rewrote secrets/README.md, fixed .gitignore so .env.example is tracked | plan/PROGRESS.md, plan/TASKS.md, plan/AI-LOG.md, secrets/README.md, .gitignore | check.ps1 CHECK PASSED; psql --version 17.12; service running; .env keys checked as set (names only) |
| 2026-11-29 | T0.2 | Wrote re-runnable bootstrap.sql (3 roles, 2 databases, extensions, revokes) and PowerShell runner/verifier that read passwords from secrets/.env without printing them; README for native and Docker setups | backend/db/bootstrap.sql, backend/db/_env.ps1, backend/db/run-bootstrap.ps1, backend/db/verify-roles.ps1, backend/db/README.md, docs/DBMS-COVERAGE.md | User ran run-bootstrap.ps1 and verify-roles.ps1; screenshots showed all roles connecting, opdesk_ai read-only + 3s, create table rejected, rolbypassrls=f, extensions in both DBs |
