[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$repositoryRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$secretDirectory = Join-Path $repositoryRoot '.secrets'
$environmentFile = Join-Path $repositoryRoot '.env'

if (Test-Path -LiteralPath $environmentFile) {
    throw 'Local secrets already exist. Preserve them and inspect the existing files before changing them.'
}

if (Test-Path -LiteralPath $secretDirectory) {
    if (@(Get-ChildItem -LiteralPath $secretDirectory -Force).Count -gt 0) {
        throw 'Local secrets already exist. Preserve them and inspect the existing files before changing them.'
    }
}
else {
    New-Item -ItemType Directory -Path $secretDirectory | Out-Null
}
$secretNames = @(
    'aiops-bootstrap-password',
    'aiops-jwt-signing-key',
    'aiops-app-password',
    'microservices-bootstrap-password',
    'microservices-auth-bootstrap-key',
    'auth-db-password',
    'products-db-password',
    'orders-db-password'
)

function New-LocalSecret {
    $bytes = New-Object byte[] 48
    $generator = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $generator.GetBytes($bytes)
    }
    finally {
        $generator.Dispose()
    }
    return [Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_')
}

$secretValues = @{}
foreach ($secretName in $secretNames) {
    $secretValue = New-LocalSecret
    $secretValues[$secretName] = $secretValue
    [System.IO.File]::WriteAllText(
        (Join-Path $secretDirectory $secretName),
        $secretValue,
        [System.Text.UTF8Encoding]::new($false))
}

$privateKeyPath = Join-Path $secretDirectory 'microservices-auth-private-key.pem'
$publicKeyPath = Join-Path $secretDirectory 'microservices-auth-public-key.pem'
& java (Join-Path $PSScriptRoot 'Generate-MicroservicesJwtKeyPair.java') $privateKeyPath $publicKeyPath
if ($LASTEXITCODE -ne 0) {
    throw 'Microservices JWT key generation failed.'
}

$environmentLines = @(
    'AIOPS_SERVER_ADDRESS=127.0.0.1',
    'AIOPS_SERVER_PORT=8080',
    'AIOPS_DB_URL=jdbc:postgresql://127.0.0.1:55432/aiops_db?connectTimeout=3&socketTimeout=5',
    'AIOPS_POSTGRES_PORT=55432',
    'LAB_POSTGRES_PORT=55433',
    'AIOPS_DB_USERNAME=aiops_app',
    "AIOPS_DB_PASSWORD=$($secretValues['aiops-app-password'])",
    "AIOPS_DATABASE_URL=postgres://aiops_app:$($secretValues['aiops-app-password'])@127.0.0.1:55432/aiops_db?connect_timeout=3",
    'AIOPS_DB_POOL_MAX=10',
    'AIOPS_DB_POOL_MIN_IDLE=2',
    'AIOPS_DB_CONNECTION_TIMEOUT_MS=3000',
    'AIOPS_DB_VALIDATION_TIMEOUT_MS=2000',
    'AIOPS_DB_STATEMENT_TIMEOUT_MS=5000',
    'AIOPS_DB_LOCK_TIMEOUT_MS=2000',
    'AIOPS_DB_IDLE_TRANSACTION_TIMEOUT_MS=60000',
    'AIOPS_CORS_ALLOWED_ORIGINS=http://127.0.0.1:5173,http://localhost:5173',
    'AIOPS_HTTP_CONNECTION_TIMEOUT=3s',
    'AIOPS_SHUTDOWN_TIMEOUT=20s',
    'LAB_AUTH_QUARKUS_SERVER_ADDRESS=127.0.0.1',
    'LAB_AUTH_QUARKUS_SERVER_PORT=18084',
    'LAB_AUTH_DB_URL=jdbc:postgresql://127.0.0.1:55433/auth_db?connectTimeout=3&socketTimeout=5',
    'LAB_AUTH_DB_USERNAME=auth_service',
    "LAB_AUTH_DB_PASSWORD=$($secretValues['auth-db-password'])",
    'LAB_AUTH_DB_POOL_MAX=10',
    'LAB_AUTH_DB_POOL_MIN_IDLE=1',
    'LAB_AUTH_DB_CONNECTION_TIMEOUT_MS=3000',
    'LAB_AUTH_DB_VALIDATION_TIMEOUT_MS=2000',
    'LAB_AUTH_BOOTSTRAP_SECRET_FILE=.secrets/microservices-auth-bootstrap-key',
    'LAB_AUTH_JWT_PRIVATE_KEY_FILE=.secrets/microservices-auth-private-key.pem',
    'LAB_AUTH_JWT_PUBLIC_KEY_FILE=.secrets/microservices-auth-public-key.pem'
)
[System.IO.File]::WriteAllLines($environmentFile, $environmentLines, [System.Text.UTF8Encoding]::new($false))
Write-Output 'Created ignored local credentials. Values were not printed.'
