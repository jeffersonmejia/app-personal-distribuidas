[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$repositoryRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$environmentFile = Join-Path $repositoryRoot '.env'
$secretDirectory = Join-Path $repositoryRoot '.secrets'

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

if (-not (Test-Path -LiteralPath $environmentFile)) {
    throw 'Missing .env. Run scripts/bootstrap/Initialize-LocalSecrets.ps1 first.'
}
foreach ($line in Get-Content -LiteralPath $environmentFile) {
    if ($line -match '^\s*#' -or $line -notmatch '^([^=]+)=(.*)$') { continue }
    [Environment]::SetEnvironmentVariable($Matches[1].Trim(), $Matches[2], 'Process')
}

$postgresPort = if ([string]::IsNullOrWhiteSpace($env:AIOPS_POSTGRES_PORT)) { '55432' } else { $env:AIOPS_POSTGRES_PORT }
if ($postgresPort -notmatch '^\d{1,5}$' -or [int]$postgresPort -lt 1 -or [int]$postgresPort -gt 65535) {
    throw 'AIOPS_POSTGRES_PORT must be a valid TCP port.'
}
if ($env:AIOPS_DATABASE_URL -notmatch '^postgres(ql)?://aiops_app:[^@]+@127\.0\.0\.1:\d+/aiops_db(?:\?|$)') {
    throw 'AIOPS_DATABASE_URL must target the local AIOps PostgreSQL database.'
}
$env:AIOPS_DATABASE_URL = $env:AIOPS_DATABASE_URL -replace '(?<=@127\.0\.0\.1:)\d+(?=/aiops_db)', $postgresPort
$env:AIOPS_BOOTSTRAP_SECRET_FILE = Join-Path $secretDirectory 'aiops-bootstrap-password'
$env:AIOPS_JWT_SIGNING_KEY_FILE = Join-Path $secretDirectory 'aiops-jwt-signing-key'
foreach ($path in @($env:AIOPS_BOOTSTRAP_SECRET_FILE, $env:AIOPS_JWT_SIGNING_KEY_FILE)) {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
        throw "Missing required local secret file '$path'. Run scripts/bootstrap/Initialize-LocalSecrets.ps1 first."
    }
}

Push-Location $repositoryRoot
try {
    docker compose --env-file $environmentFile --file compose.yaml config --quiet
    if ($LASTEXITCODE -ne 0) { throw 'Docker Compose configuration is invalid.' }
    docker compose --env-file $environmentFile --file compose.yaml up -d --wait aiops-postgres
    if ($LASTEXITCODE -ne 0) { throw 'AIOps PostgreSQL did not become healthy.' }

    Push-Location (Join-Path $repositoryRoot 'apps')
    try {
        cargo run --manifest-path healops/server/Cargo.toml --bin aiops-server
        if ($LASTEXITCODE -ne 0) { throw 'Rust AIOps server failed to start or exited with an error.' }
    }
    finally {
        Pop-Location
    }
}
finally {
    Pop-Location
}
