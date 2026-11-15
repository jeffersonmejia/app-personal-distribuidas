[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$repositoryRoot = Split-Path -Parent $PSScriptRoot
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
    'laboratory-bootstrap-password',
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

$environmentLines = @(
    'AIOPS_SERVER_ADDRESS=127.0.0.1',
    'AIOPS_SERVER_PORT=8080',
    'AIOPS_DB_URL=jdbc:postgresql://127.0.0.1:55432/aiops_db?connectTimeout=3&socketTimeout=5',
    'AIOPS_POSTGRES_PORT=55432',
    'LAB_POSTGRES_PORT=55433',
    'AIOPS_DB_USERNAME=aiops_app',
    "AIOPS_DB_PASSWORD=$($secretValues['aiops-app-password'])",
    'AIOPS_DB_POOL_MAX=10',
    'AIOPS_DB_POOL_MIN_IDLE=2',
    'AIOPS_DB_CONNECTION_TIMEOUT_MS=3000',
    'AIOPS_DB_VALIDATION_TIMEOUT_MS=2000',
    'AIOPS_CORS_ALLOWED_ORIGINS=',
    'AIOPS_HTTP_CONNECTION_TIMEOUT=3s',
    'AIOPS_SHUTDOWN_TIMEOUT=20s'
)
[System.IO.File]::WriteAllLines($environmentFile, $environmentLines, [System.Text.UTF8Encoding]::new($false))
Write-Output 'Created ignored local credentials. Values were not printed.'
