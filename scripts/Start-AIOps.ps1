[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$repositoryRoot = Split-Path -Parent $PSScriptRoot
$environmentFile = Join-Path $repositoryRoot '.env'
if ([string]::IsNullOrWhiteSpace($env:COMPOSE_PROJECT_NAME)) {
    $worktreeProjectName = (Split-Path -Leaf $repositoryRoot).ToLowerInvariant() -replace '[^a-z0-9_-]+', '-'
    $worktreeProjectName = $worktreeProjectName.Trim('-')
    if ($worktreeProjectName -notmatch '^[a-z0-9]') {
        $worktreeProjectName = "app-$worktreeProjectName"
    }
    $env:COMPOSE_PROJECT_NAME = $worktreeProjectName
}
if (-not (Test-Path -LiteralPath $environmentFile) -or
    -not (Test-Path -LiteralPath (Join-Path $repositoryRoot '.secrets\aiops-bootstrap-password')) -or
    -not (Test-Path -LiteralPath (Join-Path $repositoryRoot '.secrets\aiops-jwt-signing-key')) -or
    -not (Test-Path -LiteralPath (Join-Path $repositoryRoot '.secrets\aiops-app-password'))) {
    throw 'Missing .env. Run scripts/Initialize-LocalSecrets.ps1 first.'
}

foreach ($line in Get-Content -LiteralPath $environmentFile) {
    if ($line -match '^\s*#' -or $line -notmatch '^([^=]+)=(.*)$') {
        continue
    }
    [Environment]::SetEnvironmentVariable($Matches[1].Trim(), $Matches[2], 'Process')
}
$env:AIOPS_BOOTSTRAP_SECRET_FILE = Join-Path $repositoryRoot '.secrets\aiops-bootstrap-password'
$env:AIOPS_JWT_SIGNING_KEY_FILE = Join-Path $repositoryRoot '.secrets\aiops-jwt-signing-key'

Push-Location $repositoryRoot
try {
    docker compose --env-file $environmentFile --file compose.yaml config --quiet
    if ($LASTEXITCODE -ne 0) { throw 'Docker Compose configuration is invalid.' }

    docker compose --env-file $environmentFile --file compose.yaml up -d --wait aiops-postgres laboratory-postgres
    if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL did not become healthy.' }

    .\mvnw.cmd -pl aiops\app spring-boot:run
    if ($LASTEXITCODE -ne 0) { throw 'AIOps failed to start.' }
}
finally {
    Pop-Location
}
