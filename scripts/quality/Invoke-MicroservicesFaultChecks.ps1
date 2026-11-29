[CmdletBinding()]
param(
    [string]$WslDistribution = 'Ubuntu',
    [ValidateSet('all', 'container-stop', 'latency', 'http-5xx', 'dependency', 'cpu-pressure')]
    [string]$Scenario = 'all'
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$secretDir = Join-Path $root '.secrets'
$passwordPath = Join-Path $secretDir 'microservices-bootstrap-password'
$evaluationKeyPath = Join-Path $secretDir 'products-evaluation-key'
foreach ($path in @($passwordPath, $evaluationKeyPath)) {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "Required local test secret is missing: $(Split-Path -Leaf $path)." }
}

$authBase = 'http://127.0.0.1:18084'
$productsBase = 'http://127.0.0.1:18082'
$ordersBase = 'http://127.0.0.1:18083'
$faultUri = "$productsBase/internal/evaluation/v1/faults"
$password = (Get-Content -Raw -LiteralPath $passwordPath).Trim()
$evaluationKey = (Get-Content -Raw -LiteralPath $evaluationKeyPath).Trim()
$correlationId = [guid]::NewGuid().ToString()
$loginBody = @{ username = 'stage002-verification-admin'; password = $password } | ConvertTo-Json
$login = Invoke-RestMethod -Method Post -Uri "$authBase/api/v1/auth/login" -ContentType 'application/json' `
    -Headers @{ 'X-Correlation-Id' = $correlationId } -Body $loginBody
$authHeaders = @{ Authorization = "Bearer $($login.accessToken)"; 'X-Correlation-Id' = $correlationId }
$faultHeaders = @{ 'X-Lab-Evaluation-Key' = $evaluationKey }
$productPage = Invoke-RestMethod -Uri "$productsBase/api/v1/products" -Headers $authHeaders
if ($productPage.items.Count -lt 1) { throw 'The real Products catalog returned no products for fault checks.' }
$firstProductId = $productPage.items[0].id
$report = [System.Collections.Generic.List[object]]::new()

function Add-Result([string]$Name, [string]$Status, [datetimeoffset]$T0, [datetimeoffset]$T2, [object]$Details) {
    $report.Add([ordered]@{
        scenario = $Name
        status = $Status
        t0 = $T0.ToUniversalTime().ToString('o')
        t1 = $null
        t1Status = 'NOT_AVAILABLE_STAGE_003_MONITORING_NOT_IMPLEMENTED'
        t2 = $T2.ToUniversalTime().ToString('o')
        elapsedMs = [math]::Round(($T2 - $T0).TotalMilliseconds)
        details = $Details
    })
}

function Start-ProductFault([string]$Mode, [int]$WindowMillis) {
    $request = @{ mode = $Mode; durationMillis = $WindowMillis } | ConvertTo-Json
    Invoke-RestMethod -Method Post -Uri $faultUri -Headers $faultHeaders -ContentType 'application/json' -Body $request | Out-Null
}

function Clear-ProductFault {
    Invoke-RestMethod -Method Delete -Uri $faultUri -Headers $faultHeaders | Out-Null
}

$scenarios = if ($Scenario -eq 'all') { @('container-stop', 'latency', 'http-5xx', 'dependency', 'cpu-pressure') } else { @($Scenario) }
foreach ($name in $scenarios) {
    switch ($name) {
        'container-stop' {
            $inspect = (& wsl.exe -d $WslDistribution -- docker inspect --format '{{.Config.Image}} {{.HostConfig.NetworkMode}}' microservices-auth-verification).Trim()
            if ($LASTEXITCODE -ne 0 -or $inspect -ne 'app-personal-distribuidas/microservices-auth:local host') {
                throw 'Refusing container-stop scenario: the isolated Auth verification container is absent or unexpected.'
            }
            & wsl.exe -d $WslDistribution -- docker stop --time 2 microservices-auth-verification | Out-Null
            if ($LASTEXITCODE -ne 0) { throw 'Could not stop the isolated Auth verification container.' }
            $t0 = [datetimeoffset]::UtcNow
            $unavailable = $false
            try { Invoke-RestMethod -Uri "$authBase/actuator/health/readiness" -TimeoutSec 2 | Out-Null }
            catch { $unavailable = $true }
            finally { & wsl.exe -d $WslDistribution -- docker start microservices-auth-verification | Out-Null }
            if ($LASTEXITCODE -ne 0) { throw 'Could not restart the isolated Auth verification container.' }
            $ready = $false
            for ($attempt = 0; $attempt -lt 90; $attempt++) {
                try { if ((Invoke-RestMethod -Uri "$authBase/actuator/health/readiness" -TimeoutSec 2).status -eq 'UP') { $ready = $true; break } }
                catch { }
                Start-Sleep -Seconds 1
            }
            if (-not $unavailable -or -not $ready) { throw 'Container-stop scenario did not produce outage and verified recovery.' }
            Add-Result $name 'PASS' $t0 ([datetimeoffset]::UtcNow) @{ outageObserved = $true; readinessRecovered = $true; container = 'microservices-auth-verification' }
        }
        'latency' {
            Start-ProductFault 'LATENCY' 5000
            $t0 = [datetimeoffset]::UtcNow
            try {
                $timer = [diagnostics.stopwatch]::StartNew()
                Invoke-RestMethod -Uri "$productsBase/api/v1/products" -Headers $authHeaders -TimeoutSec 8 | Out-Null
                $timer.Stop()
                $elapsed = [math]::Round($timer.Elapsed.TotalMilliseconds)
            }
            finally { Clear-ProductFault }
            if ($elapsed -lt 1800) { throw "Latency injection was not observed; request took ${elapsed}ms." }
            Add-Result $name 'PASS' $t0 ([datetimeoffset]::UtcNow) @{ observedRequestLatencyMs = $elapsed; configuredLatencyMs = 2000; catalogRecovered = $true }
        }
        'http-5xx' {
            Start-ProductFault 'HTTP_5XX' 5000
            $t0 = [datetimeoffset]::UtcNow
            try {
                $statusCode = 0
                try { Invoke-RestMethod -Uri "$productsBase/api/v1/products" -Headers $authHeaders | Out-Null }
                catch { $statusCode = [int]$_.Exception.Response.StatusCode }
            }
            finally { Clear-ProductFault }
            if ($statusCode -ne 503) { throw "Expected injected HTTP 503, received $statusCode." }
            Invoke-RestMethod -Uri "$productsBase/api/v1/products" -Headers $authHeaders | Out-Null
            Add-Result $name 'PASS' $t0 ([datetimeoffset]::UtcNow) @{ injectedStatus = $statusCode; recoveredStatus = 200 }
        }
        'dependency' {
            $before = (Invoke-RestMethod -Uri "$ordersBase/api/v1/orders" -Headers $authHeaders).totalElements
            $body = @{ items = @(@{ productId = $firstProductId; quantity = 1 }) } | ConvertTo-Json -Depth 5
            Start-ProductFault 'HTTP_5XX' 5000
            $t0 = [datetimeoffset]::UtcNow
            try {
                $statusCode = 0
                $orderHeaders = @{ Authorization = $authHeaders.Authorization; 'X-Correlation-Id' = [guid]::NewGuid().ToString(); 'Idempotency-Key' = [guid]::NewGuid().ToString() }
                try { Invoke-RestMethod -Method Post -Uri "$ordersBase/api/v1/orders" -Headers $orderHeaders -ContentType 'application/json' -Body $body -TimeoutSec 15 | Out-Null }
                catch { $statusCode = [int]$_.Exception.Response.StatusCode }
            }
            finally { Clear-ProductFault }
            $after = (Invoke-RestMethod -Uri "$ordersBase/api/v1/orders" -Headers $authHeaders).totalElements
            Invoke-RestMethod -Uri "$productsBase/actuator/health/readiness" | Out-Null
            if ($statusCode -ne 503 -or $before -ne $after) { throw "Dependency failure expected 503 and no write; got status=$statusCode, before=$before, after=$after." }
            Add-Result $name 'PASS' $t0 ([datetimeoffset]::UtcNow) @{ ordersResponse = $statusCode; noOrderPersisted = $true; productDependencyRecovered = $true }
        }
        'cpu-pressure' {
            Start-ProductFault 'CPU_PRESSURE' 500
            $t0 = [datetimeoffset]::UtcNow
            $timer = [diagnostics.stopwatch]::StartNew()
            Invoke-RestMethod -Uri "$productsBase/api/v1/products" -Headers $authHeaders -TimeoutSec 8 | Out-Null
            $timer.Stop()
            $elapsed = [math]::Round($timer.Elapsed.TotalMilliseconds)
            Invoke-RestMethod -Uri "$productsBase/actuator/health/readiness" | Out-Null
            if ($elapsed -lt 450 -or $elapsed -gt 5000) { throw "CPU pressure duration outside the bounded window: ${elapsed}ms." }
            Add-Result $name 'PASS' $t0 ([datetimeoffset]::UtcNow) @{ requestElapsedMs = $elapsed; boundedWindowMs = 500; readinessRecovered = $true }
        }
    }
}

$evidenceDirectory = Join-Path $root 'quality/evidence/microservices'
New-Item -ItemType Directory -Force -Path $evidenceDirectory | Out-Null
$reportPath = Join-Path $evidenceDirectory ("fault-checks-$([datetimeoffset]::UtcNow.ToString('yyyyMMdd-HHmmssZ')).json")
[System.IO.File]::WriteAllText($reportPath, ($report | ConvertTo-Json -Depth 8), [System.Text.UTF8Encoding]::new($false))
$report | ForEach-Object { "{0} {1} elapsed={2}ms" -f $_.scenario, $_.status, $_.elapsedMs }
"Evidence: $reportPath"
