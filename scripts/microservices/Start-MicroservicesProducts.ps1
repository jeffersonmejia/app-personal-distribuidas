[CmdletBinding()]
param(
    [int]$PostgresPort = 0
)

$ErrorActionPreference = 'Stop'
$repositoryRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$environmentFile = Join-Path $repositoryRoot '.env'
$secretDirectory = Join-Path $repositoryRoot '.secrets'
$requiredSecrets = @(
    'aiops-bootstrap-password',
    'aiops-app-password',
    'microservices-bootstrap-password',
    'auth-db-password',
    'products-db-password',
    'orders-db-password',
    'microservices-auth-public-key.pem'
)
if (-not (Test-Path -LiteralPath $environmentFile)) {
    throw 'Missing .env. Run scripts/bootstrap/Initialize-LocalSecrets.ps1 first.'
}
foreach ($secretName in $requiredSecrets) {
    if (-not (Test-Path -LiteralPath (Join-Path $secretDirectory $secretName))) {
        throw "Missing local secret file '$secretName'. Run scripts/bootstrap/Initialize-LocalSecrets.ps1 first."
    }
}

$explicitProjectName = -not [string]::IsNullOrWhiteSpace($env:COMPOSE_PROJECT_NAME)
foreach ($line in Get-Content -LiteralPath $environmentFile) {
    if ($line -match '^\s*#' -or $line -notmatch '^([^=]+)=(.*)$') { continue }
    $name = $Matches[1].Trim()
    if ([string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($name, 'Process'))) {
        [Environment]::SetEnvironmentVariable($name, $Matches[2], 'Process')
    }
}
if (-not $explicitProjectName -and [string]::IsNullOrWhiteSpace($env:COMPOSE_PROJECT_NAME)) {
    $worktreeProjectName = (Split-Path -Leaf $repositoryRoot).ToLowerInvariant() -replace '[^a-z0-9_-]+', '-'
    $worktreeProjectName = $worktreeProjectName.Trim('-')
    if ($worktreeProjectName -notmatch '^[a-z0-9]') { $worktreeProjectName = "app-$worktreeProjectName" }
    $env:COMPOSE_PROJECT_NAME = $worktreeProjectName
}

if ($PostgresPort -eq 0) {
    if ([string]::IsNullOrWhiteSpace($env:LAB_POSTGRES_PORT)) { $PostgresPort = 55433 }
    else { $PostgresPort = [int]$env:LAB_POSTGRES_PORT }
}
if ($PostgresPort -lt 1024 -or $PostgresPort -gt 65535) {
    throw 'PostgresPort must be between 1024 and 65535.'
}
$env:LAB_POSTGRES_PORT = "$PostgresPort"
$env:LAB_PRODUCTS_SERVER_ADDRESS = if ([string]::IsNullOrWhiteSpace($env:LAB_PRODUCTS_SERVER_ADDRESS)) {
    '127.0.0.1'
} else { $env:LAB_PRODUCTS_SERVER_ADDRESS }
$env:LAB_PRODUCTS_DB_URL = "jdbc:postgresql://127.0.0.1:$PostgresPort/products_db?connectTimeout=3&socketTimeout=5"
$env:LAB_PRODUCTS_DB_USERNAME = 'products_service'
$env:LAB_PRODUCTS_DB_PASSWORD = [System.IO.File]::ReadAllText(
    (Join-Path $secretDirectory 'products-db-password')).Trim()
$env:LAB_PRODUCTS_JWT_PUBLIC_KEY_FILE = Join-Path $secretDirectory 'microservices-auth-public-key.pem'

Push-Location $repositoryRoot
try {
    docker compose --env-file $environmentFile --file compose.yaml config --quiet
    if ($LASTEXITCODE -ne 0) { throw 'Docker Compose configuration is invalid.' }
    docker compose --env-file $environmentFile --file compose.yaml up -d --wait microservices-postgres
    if ($LASTEXITCODE -ne 0) { throw 'Microservices PostgreSQL did not become healthy.' }
    .\apps\mvnw.cmd -f apps\pom.xml -pl workloads\microservices\products spring-boot:run
    if ($LASTEXITCODE -ne 0) { throw 'Microservices Products failed to start.' }
}
finally {
    Pop-Location
}
