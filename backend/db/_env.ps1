# _env.ps1: helpers shared by run-bootstrap.ps1 and verify-roles.ps1.
# Reads secrets/.env inside this script so no password is ever printed or typed on a command line.
# Dot-source it:  . "$PSScriptRoot\_env.ps1"

$script:EnvFile = Join-Path $PSScriptRoot '..\..\secrets\.env'

function Get-EnvValue([string]$Name) {
  if (-not (Test-Path $script:EnvFile)) { throw "secrets/.env not found" }
  foreach ($line in Get-Content $script:EnvFile) {
    if ($line -match "^\s*$Name=(.*)$") { return $Matches[1].Trim().Trim('"').Trim("'") }
  }
  throw "$Name is missing from secrets/.env"
}

# Returns @{ User; Password; Host; Port; Db } from a postgres://user:password@host:port/db URL stored in .env
function Get-DbUrlParts([string]$Name) {
  $v = Get-EnvValue $Name
  if ($v -notmatch '^postgres(?:ql)?://([^:/]+):([^@]+)@([^:/]+)(?::(\d+))?/([^?]+)') {
    throw "$Name in secrets/.env is not in the form postgres://user:password@host:port/database"
  }
  $port = if ($Matches[4]) { $Matches[4] } else { '5432' }
  return @{
    User     = [uri]::UnescapeDataString($Matches[1])
    Password = [uri]::UnescapeDataString($Matches[2])
    Host     = $Matches[3]
    Port     = $port
    Db       = $Matches[5]
  }
}

function Assert-Psql {
  # If psql is not on PATH (e.g. a shell started before PATH was changed), try the usual install folders.
  if (-not (Get-Command psql -ErrorAction SilentlyContinue)) {
    foreach ($bin in @('D:\Postgres\bin', 'C:\Program Files\PostgreSQL\17\bin', 'C:\Program Files\PostgreSQL\16\bin')) {
      if (Test-Path (Join-Path $bin 'psql.exe')) { $env:PATH = "$bin;$env:PATH"; break }
    }
  }
  if (-not (Get-Command psql -ErrorAction SilentlyContinue)) {
    throw "psql is not on PATH. Add D:\Postgres\bin to your PATH and reopen the terminal."
  }
}
