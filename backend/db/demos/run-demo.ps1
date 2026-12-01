# run-demo.ps1: runs one teaching demo from backend/db/demos against the TEST database (opdesk_test).
# Demos only create objects in their own `demo` schema, never in the real OPDesk tables.
# Usage (from the opdesk folder):
#   powershell -ExecutionPolicy Bypass -File backend/db/demos/run-demo.ps1 01_normalization.sql
# The connection comes from DATABASE_URL_TEST in secrets/.env; no password is printed.
param([Parameter(Mandatory = $true)][string]$File)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\..\_env.ps1"
Assert-Psql

$path = Join-Path $PSScriptRoot $File
if (-not (Test-Path $path)) { throw "Demo file not found: $path" }

$db = Get-DbUrlParts 'DATABASE_URL_TEST'
$env:PGPASSWORD = $db.Password
$env:PGCLIENTENCODING = 'UTF8'   # the demo contains the character ½ in frequency checks
try {
  psql -h $db.Host -p $db.Port -U $db.User -d $db.Db -X -v ON_ERROR_STOP=1 -f $path
  if ($LASTEXITCODE -ne 0) { throw "$File failed (psql exit code $LASTEXITCODE)" }
} finally {
  Remove-Item Env:PGPASSWORD, Env:PGCLIENTENCODING -ErrorAction SilentlyContinue
}
