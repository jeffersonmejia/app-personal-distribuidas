[CmdletBinding()]
param(
    [ValidateRange(10, 600)]
    [int]$ReadinessTimeoutSeconds = 300
)

$ErrorActionPreference = 'Stop'
$repositoryRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$environmentFile = Join-Path $repositoryRoot '.env'
$secretDirectory = Join-Path $repositoryRoot '.secrets'

if (-not (Test-Path -LiteralPath $environmentFile -PathType Leaf)) {
    throw 'Missing root .env. Run scripts/bootstrap/Initialize-LocalSecrets.ps1 first.'
}
foreach ($line in Get-Content -LiteralPath $environmentFile) {
    if ($line -match '^\s*#' -or $line -notmatch '^([^=]+)=(.*)$') { continue }
    $name = $Matches[1].Trim()
    if ([string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($name, 'Process'))) {
        [Environment]::SetEnvironmentVariable($name, $Matches[2], 'Process')
    }
}

function Get-ConfiguredPort {
    param([string]$Name, [int]$Default)
    $configuredValue = [Environment]::GetEnvironmentVariable($Name, 'Process')
    if ([string]::IsNullOrWhiteSpace($configuredValue)) { return $Default }
    $parsedPort = 0
    if (-not [int]::TryParse($configuredValue, [ref]$parsedPort) -or $parsedPort -lt 1 -or $parsedPort -gt 65535) {
        throw "$Name must be a valid TCP port."
    }
    return $parsedPort
}

$requiredSecrets = @(
    'aiops-bootstrap-password',
    'aiops-app-password',
    'aiops-jwt-signing-key',
    'microservices-bootstrap-password',
    'auth-db-password',
    'microservices-auth-bootstrap-key',
    'microservices-auth-private-key.pem',
    'microservices-auth-public-key.pem',
    'products-db-password',
    'orders-db-password'
)
foreach ($secretName in $requiredSecrets) {
    if (-not (Test-Path -LiteralPath (Join-Path $secretDirectory $secretName) -PathType Leaf)) {
        throw "Missing local secret '$secretName'. Run scripts/bootstrap/Initialize-LocalSecrets.ps1 first."
    }
}

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    throw 'Docker CLI is unavailable. Start Docker Desktop, then run this script again.'
}
& docker info --format '{{.ServerVersion}}' *> $null
if ($LASTEXITCODE -ne 0) {
    throw 'Docker Engine is unavailable. Start Docker Desktop, then run this script again.'
}

$services = @(
    [pscustomobject]@{
        Name = 'Microservices Auth'
        Script = '..\microservices\Start-MicroservicesAuth.ps1'
        ReadinessUrl = 'http://127.0.0.1:18084/actuator/health/readiness'
        Port = 18084
    },
    [pscustomobject]@{
        Name = 'Microservices Products'
        Script = '..\microservices\Start-MicroservicesProducts.ps1'
        ReadinessUrl = "http://127.0.0.1:$(Get-ConfiguredPort 'LAB_PRODUCTS_SERVER_PORT' 18082)/actuator/health/readiness"
        Port = Get-ConfiguredPort 'LAB_PRODUCTS_SERVER_PORT' 18082
    },
    [pscustomobject]@{
        Name = 'Microservices Orders'
        Script = '..\microservices\Start-MicroservicesOrders.ps1'
        ReadinessUrl = "http://127.0.0.1:$(Get-ConfiguredPort 'LAB_ORDERS_SERVER_PORT' 18083)/actuator/health/readiness"
        Port = Get-ConfiguredPort 'LAB_ORDERS_SERVER_PORT' 18083
    },
    [pscustomobject]@{
        Name = 'HealOps'
        Script = '..\healops\Start-AIOps-Rust.ps1'
        ReadinessUrl = "http://127.0.0.1:$(Get-ConfiguredPort 'AIOPS_SERVER_PORT' 8080)/actuator/health"
        Port = Get-ConfiguredPort 'AIOPS_SERVER_PORT' 8080
    }
)

$powershellPath = (Get-Process -Id $PID).Path
foreach ($service in $services) {
    $scriptPath = Join-Path $PSScriptRoot $service.Script
    if (-not (Test-Path -LiteralPath $scriptPath -PathType Leaf)) {
        throw "Startup script not found for $($service.Name): $scriptPath"
    }

    $listener = Get-NetTCPConnection -State Listen -LocalPort $service.Port -ErrorAction SilentlyContinue |
        Select-Object -First 1
    if ($listener) {
        try {
            $response = Invoke-WebRequest -Uri $service.ReadinessUrl -TimeoutSec 3 -UseBasicParsing
            if ($response.StatusCode -ge 200 -and $response.StatusCode -lt 300) {
                Write-Host "$($service.Name) is already ready at $($service.ReadinessUrl)."
                continue
            }
        }
        catch {
            # An occupied port that does not serve the expected readiness endpoint is a conflict.
        }
        throw "Port $($service.Port) is occupied, but $($service.Name) is not ready at its expected endpoint."
    }

    Write-Host "Starting $($service.Name)..."
    $arguments = '-NoProfile -ExecutionPolicy Bypass -File "{0}"' -f $scriptPath
    $process = Start-Process -FilePath $powershellPath -ArgumentList $arguments `
        -WorkingDirectory $repositoryRoot -PassThru

    $deadline = [DateTime]::UtcNow.AddSeconds($ReadinessTimeoutSeconds)
    $ready = $false
    while ([DateTime]::UtcNow -lt $deadline) {
        Start-Sleep -Seconds 2
        $process.Refresh()
        if ($process.HasExited) {
            throw "$($service.Name) launcher exited with code $($process.ExitCode) before readiness."
        }
        try {
            $response = Invoke-WebRequest -Uri $service.ReadinessUrl -TimeoutSec 3 -UseBasicParsing
            if ($response.StatusCode -ge 200 -and $response.StatusCode -lt 300) {
                $ready = $true
                break
            }
        }
        catch {
            # Keep waiting while the service initializes.
        }
    }
    if (-not $ready) {
        throw "$($service.Name) did not become ready within $ReadinessTimeoutSeconds seconds. Its startup window remains open for inspection."
    }
    Write-Host "$($service.Name) is ready at $($service.ReadinessUrl)."
}

Write-Host 'All microservices are ready. HealOps is ready; platform startup is complete.'
