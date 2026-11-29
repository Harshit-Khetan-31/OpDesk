# verify-roles.ps1: proves the T0.2 acceptance criteria. Prints results only, never passwords.
# Usage (from the opdesk folder):
#   powershell -ExecutionPolicy Bypass -File backend/db/verify-roles.ps1
$ErrorActionPreference = 'Continue'
. "$PSScriptRoot\_env.ps1"
Assert-Psql

function Invoke-As($parts, [string]$db, [string]$sql) {
  $env:PGPASSWORD = $parts.Password
  # "$_" turns psql's stderr lines into plain text (PowerShell 5.1 would otherwise print them as red exceptions)
  try { psql -h $parts.Host -p $parts.Port -U $parts.User -d $db -X -v ON_ERROR_STOP=1 -c $sql 2>&1 | ForEach-Object { "$_" } }
  finally { Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue }
}

$owner = Get-DbUrlParts 'DATABASE_URL_OWNER'
$app   = Get-DbUrlParts 'DATABASE_URL'
$ai    = Get-DbUrlParts 'DATABASE_URL_READONLY'
$test  = Get-DbUrlParts 'DATABASE_URL_TEST'

$who = "select current_user, current_database(), current_setting('default_transaction_read_only') as read_only, current_setting('statement_timeout') as stmt_timeout"

Write-Host "`n== 1. Each role connects ==" -ForegroundColor Cyan
Write-Host '-- opdesk_owner on opdesk';      Invoke-As $owner 'opdesk' $who
Write-Host '-- opdesk_app on opdesk';        Invoke-As $app   'opdesk' $who
Write-Host '-- opdesk_ai on opdesk';         Invoke-As $ai    'opdesk' $who
Write-Host '-- opdesk_owner on opdesk_test (DATABASE_URL_TEST)'; Invoke-As $test $test.Db $who

Write-Host "`n== 2. opdesk_ai cannot create a table (expect an error) ==" -ForegroundColor Cyan
Invoke-As $ai 'opdesk' 'create table ai_should_fail (x int)'

Write-Host "`n== 3. Role flags (expect bypassrls = f for all three) ==" -ForegroundColor Cyan
Invoke-As $owner 'opdesk' "select rolname, rolsuper, rolbypassrls, rolcanlogin from pg_roles where rolname like 'opdesk_%' order by rolname"

Write-Host "`n== 4. Extensions in both databases ==" -ForegroundColor Cyan
$ext = "select extname, extversion from pg_extension where extname in ('btree_gist','pg_trgm','pgcrypto') order by extname"
Write-Host '-- opdesk';      Invoke-As $owner 'opdesk' $ext
Write-Host '-- opdesk_test'; Invoke-As $test $test.Db $ext
