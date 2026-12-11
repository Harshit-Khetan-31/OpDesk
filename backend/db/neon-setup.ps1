# neon-setup.ps1: one-time setup of the OPDesk database on Neon (docs/DEPLOY.md, step 1). Re-runnable.
# Run from the opdesk folder:
#   powershell -ExecutionPolicy Bypass -File backend/db/neon-setup.ps1
# It asks for the Neon connection string once (input hidden), makes three strong role passwords, creates the
# roles, the opdesk database and the extensions, runs the migrations and loads the demo data. Every value is
# kept in secrets/.env.neon (git-ignored); nothing secret is printed.
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\_env.ps1"
Assert-Psql

$out = Join-Path $PSScriptRoot '..\..\secrets\.env.neon'
$vals = @{}
if (Test-Path $out) {
  foreach ($l in Get-Content $out) { if ($l -match '^\s*([A-Z_]+)=(.*)$') { $vals[$Matches[1]] = $Matches[2].Trim() } }
}
if (-not $vals['NEON_ADMIN_URL']) {
  $sec = Read-Host 'Paste the Neon connection string (it starts with postgresql://neondb_owner:...)' -AsSecureString
  $vals['NEON_ADMIN_URL'] = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
}
# Accept what the Neon console copies: a bare URL, or `psql 'postgresql://...'`.
$admin = ($vals['NEON_ADMIN_URL'] -replace '^\s*psql\s+', '').Trim().Trim("'").Trim('"')
if ($admin -notmatch '^postgres(?:ql)?://[^:/]+:[^@]+@([^/?]+)/[^?]+') {
  throw 'That is not a postgresql://user:password@host/database connection string. Copy it again from the Neon console.'
}
$poolHost = $Matches[1]
$directHost = $poolHost -replace '-pooler', ''   # LISTEN/NOTIFY (live queue) needs the direct, unpooled endpoint
$admin = $admin.Replace($poolHost, $directHost)
$vals['NEON_ADMIN_URL'] = $admin

function New-Pass {
  $chars = [char[]]'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
  $bytes = New-Object byte[] 32
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  -join ($bytes | ForEach-Object { $chars[$_ % $chars.Length] })
}
foreach ($k in 'OPDESK_OWNER_PASSWORD', 'OPDESK_APP_PASSWORD', 'OPDESK_AI_PASSWORD') { if (-not $vals[$k]) { $vals[$k] = New-Pass } }
$url = { param($user, $pw) "postgresql://${user}:${pw}@${directHost}/opdesk?sslmode=require" }
$vals['DATABASE_URL_OWNER']    = & $url 'opdesk_owner' $vals['OPDESK_OWNER_PASSWORD']
$vals['DATABASE_URL']          = & $url 'opdesk_app'   $vals['OPDESK_APP_PASSWORD']
$vals['DATABASE_URL_READONLY'] = & $url 'opdesk_ai'    $vals['OPDESK_AI_PASSWORD']
$keys = 'NEON_ADMIN_URL', 'OPDESK_OWNER_PASSWORD', 'OPDESK_APP_PASSWORD', 'OPDESK_AI_PASSWORD', 'DATABASE_URL_OWNER', 'DATABASE_URL', 'DATABASE_URL_READONLY'
Set-Content -Path $out -Encoding ascii -Value ($keys | ForEach-Object { "$_=$($vals[$_])" })
Write-Host "1/4 Connection strings saved in secrets/.env.neon (values not shown)."

$env:OPDESK_OWNER_PASSWORD = $vals['OPDESK_OWNER_PASSWORD']
$env:OPDESK_APP_PASSWORD   = $vals['OPDESK_APP_PASSWORD']
$env:OPDESK_AI_PASSWORD    = $vals['OPDESK_AI_PASSWORD']
try {
  Write-Host '2/4 Creating roles, the opdesk database and extensions on Neon...'
  psql $admin -v ON_ERROR_STOP=1 -q -f (Join-Path $PSScriptRoot 'neon-bootstrap.sql')
  if ($LASTEXITCODE -ne 0) { throw "neon-bootstrap.sql failed (psql exit code $LASTEXITCODE)" }
} finally {
  Remove-Item Env:OPDESK_OWNER_PASSWORD, Env:OPDESK_APP_PASSWORD, Env:OPDESK_AI_PASSWORD -ErrorAction SilentlyContinue
}

# The db scripts read secrets/.env, but variables already set in the process win (dotenv override: false),
# so these point them at Neon for this run only.
$env:DATABASE_URL_OWNER    = $vals['DATABASE_URL_OWNER']
$env:DATABASE_URL          = $vals['DATABASE_URL']
$env:DATABASE_URL_READONLY = $vals['DATABASE_URL_READONLY']
Push-Location (Join-Path $PSScriptRoot '..')
try {
  Write-Host '3/4 Running the migrations on Neon...'
  npm run db:migrate
  if ($LASTEXITCODE -ne 0) { throw 'migrations failed' }
  Write-Host '4/4 Loading the demo data on Neon (this takes a few minutes)...'
  npm run db:seed
  if ($LASTEXITCODE -ne 0) { throw 'seed failed' }
} finally {
  Pop-Location
  Remove-Item Env:DATABASE_URL_OWNER, Env:DATABASE_URL, Env:DATABASE_URL_READONLY -ErrorAction SilentlyContinue
}
Write-Host ''
Write-Host 'Neon is ready. Next: open secrets\.env.neon in Notepad and copy DATABASE_URL and DATABASE_URL_READONLY into Render.'
