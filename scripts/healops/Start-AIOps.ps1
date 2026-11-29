[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$repositoryRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$environmentFile = Join-Path $repositoryRoot '.env'
if ([string]::IsNullOrWhiteSpace($env:COMPOSE_PROJECT_NAME)) {
    $worktreeProjectName = (Split-Path -Leaf $repositoryRoot).ToLowerInvariant() -replace '[^a-z0-9_-]+', '-'
    $worktreeProjectName = $worktreeProjectName.Trim('-')
    if ($worktreeProjectName -notmatch '^[a-z0-9]') {
        $worktreeProjectName = "app-$worktreeProjectName"
    }
    $gitBranch = & git -C $repositoryRoot branch --show-current 2>$null
    if ($LASTEXITCODE -eq 0 -and -not [string]::IsNullOrWhiteSpace($gitBranch)) {
        $branchSuffix = $gitBranch.ToLowerInvariant() -replace '[^a-z0-9_-]+', '-'
        $branchSuffix = $branchSuffix.Trim('-')
        $maximumBranchLength = 63 - $worktreeProjectName.Length - 1
        if ($branchSuffix.Length -gt $maximumBranchLength) {
            $branchSuffix = $branchSuffix.Substring(0, $maximumBranchLength).TrimEnd('-')
        }
        if (-not [string]::IsNullOrWhiteSpace($branchSuffix)) {
            $worktreeProjectName = "$worktreeProjectName-$branchSuffix"
        }
    }
    $env:COMPOSE_PROJECT_NAME = $worktreeProjectName
}
if (-not (Test-Path -LiteralPath $environmentFile) -or
    -not (Test-Path -LiteralPath (Join-Path $repositoryRoot '.secrets\aiops-bootstrap-password')) -or
    -not (Test-Path -LiteralPath (Join-Path $repositoryRoot '.secrets\aiops-jwt-signing-key')) -or
    -not (Test-Path -LiteralPath (Join-Path $repositoryRoot '.secrets\aiops-app-password'))) {
    throw 'Missing .env. Run scripts/bootstrap/Initialize-LocalSecrets.ps1 first.'
}

foreach ($line in Get-Content -LiteralPath $environmentFile) {
    if ($line -match '^\s*#' -or $line -notmatch '^([^=]+)=(.*)$') {
        continue
    }
    [Environment]::SetEnvironmentVariable($Matches[1].Trim(), $Matches[2], 'Process')
}
$aiopsPostgresPort = if ([string]::IsNullOrWhiteSpace($env:AIOPS_POSTGRES_PORT)) { '55432' } else { $env:AIOPS_POSTGRES_PORT }
if ($aiopsPostgresPort -notmatch '^\d{1,5}$' -or [int]$aiopsPostgresPort -lt 1 -or [int]$aiopsPostgresPort -gt 65535) {
    throw 'AIOPS_POSTGRES_PORT must be a valid TCP port.'
}
if ($env:AIOPS_DB_URL -notmatch '^jdbc:postgresql://127\.0\.0\.1:\d+/') {
    throw 'AIOPS_DB_URL must target the local PostgreSQL listener.'
}
$env:AIOPS_DB_URL = $env:AIOPS_DB_URL -replace '^jdbc:postgresql://127\.0\.0\.1:\d+/', "jdbc:postgresql://127.0.0.1:$aiopsPostgresPort/"
$env:AIOPS_BOOTSTRAP_SECRET_FILE = Join-Path $repositoryRoot '.secrets\aiops-bootstrap-password'
$env:AIOPS_JWT_SIGNING_KEY_FILE = Join-Path $repositoryRoot '.secrets\aiops-jwt-signing-key'

Push-Location $repositoryRoot
try {
    docker compose --env-file $environmentFile --file compose.yaml config --quiet
    if ($LASTEXITCODE -ne 0) { throw 'Docker Compose configuration is invalid.' }

    docker compose --env-file $environmentFile --file compose.yaml up -d --wait aiops-postgres microservices-postgres
    if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL did not become healthy.' }

    .\apps\mvnw.cmd -f apps\pom.xml -pl healops\legacy spring-boot:run
    if ($LASTEXITCODE -ne 0) { throw 'AIOps failed to start.' }
}
finally {
    Pop-Location
}
