# run-bootstrap.ps1: runs backend/db/bootstrap.sql as the PostgreSQL superuser.
# Usage (from the opdesk folder):
#   powershell -ExecutionPolicy Bypass -File backend/db/run-bootstrap.ps1
# Passwords come from secrets/.env and are passed to psql as environment variables.
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\_env.ps1"
Assert-Psql

$owner = Get-DbUrlParts 'DATABASE_URL_OWNER'
$app   = Get-DbUrlParts 'DATABASE_URL'
$ai    = Get-DbUrlParts 'DATABASE_URL_READONLY'
$superUser = Get-EnvValue 'POSTGRES_USER'
$superPass = Get-EnvValue 'POSTGRES_PASSWORD'

$env:PGPASSWORD              = $superPass
$env:OPDESK_OWNER_PASSWORD   = $owner.Password
$env:OPDESK_APP_PASSWORD     = $app.Password
$env:OPDESK_AI_PASSWORD      = $ai.Password
try {
  psql -h localhost -p 5432 -U $superUser -d postgres -v ON_ERROR_STOP=1 -f (Join-Path $PSScriptRoot 'bootstrap.sql')
  if ($LASTEXITCODE -ne 0) { throw "bootstrap.sql failed (psql exit code $LASTEXITCODE)" }
} finally {
  Remove-Item Env:PGPASSWORD, Env:OPDESK_OWNER_PASSWORD, Env:OPDESK_APP_PASSWORD, Env:OPDESK_AI_PASSWORD -ErrorAction SilentlyContinue
}
