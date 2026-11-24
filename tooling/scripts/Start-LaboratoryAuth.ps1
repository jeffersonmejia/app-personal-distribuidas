[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$repositoryRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$environmentFile = Join-Path $repositoryRoot '.env'
$secretDirectory = Join-Path $repositoryRoot '.secrets'
$requiredSecrets = @(
    'auth-db-password',
    'laboratory-bootstrap-password',
    'products-db-password',
    'orders-db-password',
    'laboratory-auth-bootstrap-key',
    'laboratory-auth-private-key.pem',
    'laboratory-auth-public-key.pem'
)
if (-not (Test-Path -LiteralPath $environmentFile)) {
    throw 'Missing .env. Run tooling/scripts/Initialize-LocalSecrets.ps1 first.'
}
foreach ($secretName in $requiredSecrets) {
    if (-not (Test-Path -LiteralPath (Join-Path $secretDirectory $secretName))) {
        throw "Missing local secret file '$secretName'. Run tooling/scripts/Initialize-LocalSecrets.ps1 first."
    }
}

if ([string]::IsNullOrWhiteSpace($env:COMPOSE_PROJECT_NAME)) {
    $worktreeProjectName = (Split-Path -Leaf $repositoryRoot).ToLowerInvariant() -replace '[^a-z0-9_-]+', '-'
    $worktreeProjectName = $worktreeProjectName.Trim('-')
    if ($worktreeProjectName -notmatch '^[a-z0-9]') { $worktreeProjectName = "app-$worktreeProjectName" }
    $env:COMPOSE_PROJECT_NAME = $worktreeProjectName
}

foreach ($line in Get-Content -LiteralPath $environmentFile) {
    if ($line -match '^\s*#' -or $line -notmatch '^([^=]+)=(.*)$') { continue }
    [Environment]::SetEnvironmentVariable($Matches[1].Trim(), $Matches[2], 'Process')
}
$env:LAB_AUTH_BOOTSTRAP_SECRET_FILE = Join-Path $secretDirectory 'laboratory-auth-bootstrap-key'
$env:LAB_AUTH_JWT_PRIVATE_KEY_FILE = Join-Path $secretDirectory 'laboratory-auth-private-key.pem'
$env:LAB_AUTH_JWT_PUBLIC_KEY_FILE = Join-Path $secretDirectory 'laboratory-auth-public-key.pem'

Push-Location $repositoryRoot
try {
    docker compose --env-file $environmentFile --file compose.yaml config --quiet
    if ($LASTEXITCODE -ne 0) { throw 'Docker Compose configuration is invalid.' }
    docker compose --env-file $environmentFile --file compose.yaml up -d --wait laboratory-postgres
    if ($LASTEXITCODE -ne 0) { throw 'Laboratory PostgreSQL did not become healthy.' }
    .\mvnw.cmd -pl apps\laboratorio\auth spring-boot:run
    if ($LASTEXITCODE -ne 0) { throw 'Laboratory Auth failed to start.' }
}
finally {
    Pop-Location
}
