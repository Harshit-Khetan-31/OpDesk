# psql.ps1: opens psql as opdesk_owner (or opdesk_app with -App) without typing a password (read from secrets/.env, never printed).
# Usage (from the opdesk folder):
#   powershell -ExecutionPolicy Bypass -File backend/db/psql.ps1                 # interactive, dev DB (opdesk)
#   powershell -ExecutionPolicy Bypass -File backend/db/psql.ps1 -Test           # interactive, opdesk_test
#   powershell -ExecutionPolicy Bypass -File backend/db/psql.ps1 -Test -c "\d+ patients"
#   powershell -ExecutionPolicy Bypass -File backend/db/psql.ps1 -Test -f some-script.sql
#   powershell -ExecutionPolicy Bypass -File backend/db/psql.ps1 -App -f backend/db/demos/03_explain.sql
#     -App connects as opdesk_app (DATABASE_URL), so Row-Level Security applies as it does for the API.
param([switch]$Test, [switch]$App, [string]$c, [string]$f)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\_env.ps1"
Assert-Psql

$db = Get-DbUrlParts ($(if ($Test) { 'DATABASE_URL_TEST' } elseif ($App) { 'DATABASE_URL' } else { 'DATABASE_URL_OWNER' }))
$env:PGPASSWORD = $db.Password
$env:PGCLIENTENCODING = 'UTF8'
try {
  if ($f)     { psql -h $db.Host -p $db.Port -U $db.User -d $db.Db -X -v ON_ERROR_STOP=1 -f $f }
  elseif ($c) { psql -h $db.Host -p $db.Port -U $db.User -d $db.Db -X -c $c }
  else    { psql -h $db.Host -p $db.Port -U $db.User -d $db.Db -X }
} finally {
  Remove-Item Env:PGPASSWORD, Env:PGCLIENTENCODING -ErrorAction SilentlyContinue
}
