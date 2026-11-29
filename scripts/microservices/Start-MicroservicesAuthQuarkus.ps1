[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$repositoryRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$environmentFile = Join-Path $repositoryRoot '.env'
$secretDirectory = Join-Path $repositoryRoot '.secrets'
$requiredSecrets = @(
    'auth-db-password',
    'microservices-auth-bootstrap-key',
    'microservices-auth-private-key.pem',
    'microservices-auth-public-key.pem'
)
if (-not (Test-Path -LiteralPath $environmentFile -PathType Leaf)) {
    throw 'Missing .env. Run scripts/bootstrap/Initialize-LocalSecrets.ps1 first.'
}
foreach ($secretName in $requiredSecrets) {
    if (-not (Test-Path -LiteralPath (Join-Path $secretDirectory $secretName) -PathType Leaf)) {
        throw "Missing local secret file '$secretName'. Run scripts/bootstrap/Initialize-LocalSecrets.ps1 first."
    }
}

foreach ($line in Get-Content -LiteralPath $environmentFile) {
    if ($line -match '^\s*#' -or $line -notmatch '^([^=]+)=(.*)$') { continue }
    [Environment]::SetEnvironmentVariable($Matches[1].Trim(), $Matches[2], 'Process')
}
$env:LAB_AUTH_DB_PASSWORD_FILE = Join-Path $secretDirectory 'auth-db-password'
$env:LAB_AUTH_BOOTSTRAP_SECRET_FILE = Join-Path $secretDirectory 'microservices-auth-bootstrap-key'
$env:LAB_AUTH_JWT_PRIVATE_KEY_FILE = Join-Path $secretDirectory 'microservices-auth-private-key.pem'
$env:LAB_AUTH_JWT_PUBLIC_KEY_FILE = Join-Path $secretDirectory 'microservices-auth-public-key.pem'
$env:LAB_AUTH_JWT_PUBLIC_KEY_LOCATION = ([System.Uri]::new($env:LAB_AUTH_JWT_PUBLIC_KEY_FILE)).AbsoluteUri
$env:LAB_AUTH_QUARKUS_SERVER_ADDRESS = '127.0.0.1'
$env:LAB_AUTH_QUARKUS_SERVER_PORT = '18084'

Push-Location $repositoryRoot
try {
    docker compose --env-file $environmentFile --file compose.yaml config --quiet
    if ($LASTEXITCODE -ne 0) { throw 'Docker Compose configuration is invalid.' }
    docker compose --env-file $environmentFile --file compose.yaml up -d --wait microservices-postgres
    if ($LASTEXITCODE -ne 0) { throw 'Microservices PostgreSQL did not become healthy.' }
    .\apps\mvnw.cmd -f apps\workloads\microservices\auth\pom.xml quarkus:dev
    if ($LASTEXITCODE -ne 0) { throw 'Microservices Auth Quarkus failed to start.' }
}
finally {
    Pop-Location
}
