# Start here (10 minutes)

You're building **OPDesk**, a clinic management and analytics platform, with Claude Code. This page gets you from zero to your first task.

## 1. Install once (Windows)
| Tool | Why | Check it works |
|---|---|---|
| **Git for Windows** (includes Git Bash) | version control, and Claude Code hooks use it | `git --version` |
| **Node.js 22 LTS** (or newer LTS) | backend and frontend | `node -v` |
| **Docker Desktop** *or* **PostgreSQL 17 installer** | the database | `docker -v` or `psql --version` |
| **Claude Code** | your AI pair programmer | `claude --version` |
| **VS Code** + the "PostgreSQL" or "SQLTools" extension | to look at tables yourself | — |

## 2. Set up secrets (2 minutes)
1. Copy `secrets/.env.example` to `secrets/.env`.
2. Fill in the values by following `secrets/README.md`. For now you only need the database lines and `JWT_SECRET`. Keep `AI_MODE=mock` and `NOTIFY_PROVIDER=mock`.
3. Never paste these values into chat or commit them. Git already ignores this file.

## 3. Open the project in Claude Code
```bash
cd opdesk
claude
```
The session-start hook prints the progress and lessons. Then type:

```
/start
```

Claude reads the plan and tells you the next task (on day one that's **T0.1**). To run a specific task:

```
/task T0.2
```

## 4. The daily loop
1. `/start` → see what's next
2. `/task Tx.y` → Claude does one task and shows you proof that it works
3. Check it yourself in the browser or database
4. `/checkpoint` → runs the checks, ticks the task, updates progress, commits
5. Before you stop: `/handoff` → writes the exact next prompt for tomorrow

Other useful commands: `/review` (reviews your changes), `/explain <file or concept>` (explains it like a viva answer), `/migrate <name>` (new DB migration done properly), `/ui-check <page>` (design check).

## 5. What you own
You're solo, so you own everything, but Claude works on **one half at a time**:
- **Database** → `backend/db/` (this is where most of your marks come from)
- **Backend API** → `backend/app/`
- **Frontend** → `frontend/src/`
- **The handshake between the halves** → `contracts/API.md` (always changed first)

## 6. If something goes wrong
- Claude invents a column or route → say "check the migration / contract first". The rule is in CLAUDE.md section 4.
- Tests fail at `/checkpoint` → it stops and won't commit. Ask Claude to fix the failure first.
- A hook blocks an edit → read its message. It found a secret, a raw colour, or banned wording.
- You get lost → open `plan/PROGRESS.md`.
