# OPDesk one-command check (Windows PowerShell).
# Run from the repo root:  powershell -ExecutionPolicy Bypass -File scripts/check.ps1
# Exits 1 if anything fails. /checkpoint refuses to commit if this fails.
$ErrorActionPreference = 'Continue'
Set-Location (Join-Path $PSScriptRoot '..')
$script:Fail = $false
function Step($t) { Write-Host "`n== $t ==" -ForegroundColor Cyan }
function Bad($t)  { Write-Host "  FAIL: $t" -ForegroundColor Red; $script:Fail = $true }
function Ok($t)   { Write-Host "  ok: $t" -ForegroundColor Green }

Step '1. Required structure'
$required = @('CLAUDE.md','AGENTS.md','START-HERE.md','README.md','.gitignore','.claude/settings.json',
  '.claude/hooks/session-start.mjs','.claude/hooks/guard.mjs','.claude/hooks/plan-sync.mjs',
  'secrets/.env.example','secrets/README.md','plan/PLAN.md','plan/TASKS.md','plan/PROGRESS.md',
  'plan/DECISIONS.md','plan/LESSONS.md','plan/AI-LOG.md','contracts/API.md','docs/DATA-MODEL.md',
  'backend/CLAUDE.md','frontend/CLAUDE.md','frontend/src/styles/tokens.css')
$missing = $required | Where-Object { -not (Test-Path $_) }
if ($missing) { $missing | ForEach-Object { Bad "missing $_" } } else { Ok 'all required files present' }
git ls-files --error-unmatch secrets/.env 2>$null | Out-Null
if ($LASTEXITCODE -eq 0) { Bad 'secrets/.env is tracked by git!' } else { Ok 'secrets/.env not tracked' }

Step '2. Hooks and JSON'
Get-ChildItem .claude/hooks/*.mjs | ForEach-Object {
  node --check $_.FullName; if ($LASTEXITCODE -ne 0) { Bad "syntax error in $($_.Name)" }
}
$json = @('.claude/settings.json') + (Get-ChildItem contracts/examples/*.json | ForEach-Object { $_.FullName })
foreach ($j in $json) { try { Get-Content $j -Raw | ConvertFrom-Json | Out-Null } catch { Bad "invalid JSON $j" } }
Ok 'hooks parse; JSON checked'

Step '3. Prompts match tasks'
$ids = Select-String -Path plan/TASKS.md -Pattern '\*\*(T\d+\.\d+)\*\*' -AllMatches | ForEach-Object { $_.Matches } | ForEach-Object { $_.Groups[1].Value }
$noPrompt = $ids | Where-Object { -not (Test-Path "prompts/$_.md") }
if ($noPrompt) { Bad "missing prompts: $($noPrompt -join ', ')" } else { Ok "$($ids.Count) tasks, all have prompts" }

Step '4. Secret / overclaim / design-token scan'
node .claude/hooks/guard.mjs --scan
if ($LASTEXITCODE -ne 0) { $script:Fail = $true }

function Run-Npm($dir, [string[]]$scripts) {
  if (-not (Test-Path "$dir/package.json")) { Ok "${dir}: not scaffolded yet (skipped)"; return }
  if (-not (Test-Path "$dir/node_modules")) { Bad "${dir}: run 'npm ci' in $dir first"; return }
  $pkg = Get-Content "$dir/package.json" -Raw | ConvertFrom-Json
  foreach ($s in $scripts) {
    if (-not ($pkg.scripts.PSObject.Properties.Name -contains $s)) { Bad "${dir}: package.json has no '$s' script"; continue }
    Push-Location $dir; npm run --silent $s; $code = $LASTEXITCODE; Pop-Location
    if ($code -eq 0) { Ok "${dir}: npm run $s" } else { Bad "${dir}: npm run $s" }
  }
}
Step '5. Backend';  Run-Npm 'backend'  @('typecheck','lint','test')
Step '6. Frontend'; Run-Npm 'frontend' @('typecheck','lint')

Write-Host ''
if ($script:Fail) { Write-Host 'CHECK FAILED' -ForegroundColor Red; exit 1 }
Write-Host 'CHECK PASSED' -ForegroundColor Green; exit 0
