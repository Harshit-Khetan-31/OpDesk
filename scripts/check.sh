#!/usr/bin/env bash
# OPDesk one-command check (macOS/Linux/Git Bash). Windows PowerShell: scripts/check.ps1
# Exits non-zero on the first failing section. /checkpoint refuses to commit if this fails.
set -u
cd "$(dirname "$0")/.."
FAIL=0
step() { printf '\n== %s ==\n' "$1"; }
bad()  { printf '  FAIL: %s\n' "$1"; FAIL=1; }
ok()   { printf '  ok: %s\n' "$1"; }

step "1. Required structure"
for f in CLAUDE.md AGENTS.md START-HERE.md README.md .gitignore .claude/settings.json \
         .claude/hooks/session-start.mjs .claude/hooks/guard.mjs .claude/hooks/plan-sync.mjs \
         secrets/.env.example secrets/README.md plan/PLAN.md plan/TASKS.md plan/PROGRESS.md \
         plan/DECISIONS.md plan/LESSONS.md plan/AI-LOG.md contracts/API.md docs/DATA-MODEL.md \
         backend/CLAUDE.md frontend/CLAUDE.md frontend/src/styles/tokens.css; do
  [ -f "$f" ] || bad "missing $f"
done
[ $FAIL -eq 0 ] && ok "all required files present"
if git ls-files --error-unmatch secrets/.env >/dev/null 2>&1; then bad "secrets/.env is tracked by git!"; else ok "secrets/.env not tracked"; fi

step "2. Hooks and JSON"
for h in .claude/hooks/*.mjs; do node --check "$h" || bad "syntax error in $h"; done
node -e '
const fs=require("fs"),p=require("path");
const files=[".claude/settings.json",...fs.readdirSync("contracts/examples").filter(f=>f.endsWith(".json")).map(f=>p.join("contracts/examples",f))];
let bad=0; for(const f of files){try{JSON.parse(fs.readFileSync(f,"utf8"))}catch(e){console.log("  FAIL: invalid JSON "+f+": "+e.message);bad=1}}
process.exit(bad)' || FAIL=1
ok "hooks parse; JSON valid"

step "3. Prompts match tasks"
node -e '
const fs=require("fs");
const ids=[...fs.readFileSync("plan/TASKS.md","utf8").matchAll(/\*\*(T\d+\.\d+)\*\*/g)].map(m=>m[1]);
const missing=ids.filter(id=>!fs.existsSync("prompts/"+id+".md"));
if(missing.length){console.log("  FAIL: missing prompts: "+missing.join(", "));process.exit(1)}
console.log("  ok: "+ids.length+" tasks, all have prompts")' || FAIL=1

step "4. Secret / overclaim / design-token scan"
node .claude/hooks/guard.mjs --scan || FAIL=1

run_npm() { # $1=dir, rest=scripts
  local dir=$1; shift
  if [ ! -f "$dir/package.json" ]; then ok "$dir: not scaffolded yet (skipped)"; return; fi
  if [ ! -d "$dir/node_modules" ]; then bad "$dir: run 'npm ci' in $dir first"; return; fi
  for s in "$@"; do
    if node -e "process.exit(require('./$dir/package.json').scripts?.['$s']?0:1)"; then
      (cd "$dir" && npm run --silent "$s") && ok "$dir: npm run $s" || bad "$dir: npm run $s"
    else
      bad "$dir: package.json has no '$s' script"
    fi
  done
}
step "5. Backend"
run_npm backend typecheck lint test
step "6. Frontend"
run_npm frontend typecheck lint

printf '\n'
if [ $FAIL -ne 0 ]; then echo "CHECK FAILED"; exit 1; fi
echo "CHECK PASSED"
