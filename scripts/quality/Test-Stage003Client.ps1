[CmdletBinding()]
param(
    [ValidateSet('desktop', 'mobile', 'both')][string]$Viewport = 'desktop',
    [ValidateSet('events', 'signals', 'network')][string]$Scenario = 'events',
    [switch]$IncludeAccessibility,
    [string]$PrometheusExecutable = ''
)

$ErrorActionPreference = 'Stop'
$repositoryRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$runId = "stage003-$Scenario-" + [DateTimeOffset]::UtcNow.ToString('yyyyMMddHHmmss') + '-' + [guid]::NewGuid().ToString('N').Substring(0, 8)
$containerSuffix = '-s003signals-' + [guid]::NewGuid().ToString('N').Substring(0, 8)
$microservicesCreated = $false
$outputDirectory = Join-Path $repositoryRoot "apps\workloads\ml\runs\temp\$runId"
$portForwardStatePath = Join-Path $outputDirectory 'rootlesskit-loopback-ports.json'
$harness = Join-Path $repositoryRoot 'quality\integration\aiops-client-e2e'
$environmentBackup = @{}
$children = [Collections.Generic.List[System.Diagnostics.Process]]::new()
$databaseCreated = $false
$verdict = 'FAIL'
$cleanupFailed = $false

function Set-TestEnvironment([string]$Name, [string]$Value) {
    if (-not $environmentBackup.ContainsKey($Name)) {
        $environmentBackup[$Name] = [Environment]::GetEnvironmentVariable($Name, 'Process')
    }
    [Environment]::SetEnvironmentVariable($Name, $Value, 'Process')
}

function Start-TestChild([string]$Name, [string]$Executable, [string[]]$Arguments, [string]$Directory) {
    $parameters = @{
        FilePath = $Executable; WorkingDirectory = $Directory; WindowStyle = 'Hidden'; PassThru = $true
        RedirectStandardOutput = (Join-Path $outputDirectory "$Name.stdout.log")
        RedirectStandardError = (Join-Path $outputDirectory "$Name.stderr.log")
    }
    if ($Arguments.Count -gt 0) { $parameters.ArgumentList = $Arguments }
    $child = Start-Process @parameters
    $children.Add($child)
    return $child
}

function Wait-TestEndpoint([string]$Url, [System.Diagnostics.Process]$Child) {
    $deadline = [DateTimeOffset]::UtcNow.AddSeconds(45)
    while ([DateTimeOffset]::UtcNow -lt $deadline) {
        if ($Child.HasExited) { throw 'A test service exited before readiness; inspect the local run logs.' }
        try {
            $response = Invoke-WebRequest -Uri $Url -TimeoutSec 2 -SkipHttpErrorCheck
            if ($response.StatusCode -eq 200) { return }
        } catch { }
        Start-Sleep -Milliseconds 250
    }
    throw 'A test service failed to become ready within 45 seconds.'
}

Push-Location $repositoryRoot
try {
    $requiredPorts = if ($Scenario -eq 'network') { @(55442, 18081, 18082, 18083) } else { @(8080, 9090, 5173, 55441) }
    if ($Scenario -eq 'signals') { $requiredPorts += @(9091, 55442, 18081, 18082, 18083) }
    foreach ($port in $requiredPorts) {
        if (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) {
            throw "Required test port $port is occupied. Existing services were not changed."
        }
    }
    foreach ($secret in @('aiops-app-password', 'aiops-bootstrap-password', 'aiops-jwt-signing-key')) {
        if (-not (Test-Path -LiteralPath (Join-Path $repositoryRoot ".secrets\$secret") -PathType Leaf)) {
            throw "Required local secret file is absent: $secret"
        }
    }
    New-Item -ItemType Directory -Path $outputDirectory -Force | Out-Null
    if ($Scenario -eq 'network') {
        & (Join-Path $repositoryRoot 'scripts\bootstrap\Initialize-MissingMicroservicesSecrets.ps1')
        wsl.exe -d Ubuntu -- systemctl --user start docker
        if ($LASTEXITCODE -ne 0) { throw 'The configured rootless Docker service could not start.' }
        foreach ($image in @('microservices-auth', 'microservices-products', 'microservices-orders')) {
            wsl.exe -d Ubuntu -- docker image inspect "app-personal-distribuidas/$image`:local" --format '{{.Id}}' | Out-Null
            if ($LASTEXITCODE -ne 0) { throw 'Network setup requires previously built microservices images.' }
        }
    } elseif ($Scenario -eq 'signals') {
        if (-not (Test-Path -LiteralPath $PrometheusExecutable -PathType Leaf)) { throw 'Signals requires the installed Prometheus executable path.' }
        & (Join-Path $repositoryRoot 'scripts\bootstrap\Initialize-MissingMicroservicesSecrets.ps1')
        Push-Location (Join-Path $repositoryRoot 'apps')
        try { cargo build --manifest-path healops/server/Cargo.toml --locked --offline --features container-observer --bin aiops-server --bin aiops-container-observer }
        finally { Pop-Location }
        if ($LASTEXITCODE -ne 0) { throw 'Rust signal observer failed to build.' }
        .\apps\mvnw.cmd -f apps\workloads\microservices\auth\pom.xml -q -DskipTests package
        if ($LASTEXITCODE -ne 0) { throw 'Quarkus Auth package failed to build.' }
        .\apps\mvnw.cmd -f apps\pom.xml -q -pl workloads/microservices/products,workloads/microservices/orders -am -DskipTests package
        if ($LASTEXITCODE -ne 0) { throw 'Instrumented Orders package failed to build.' }
        & (Join-Path $repositoryRoot 'scripts\microservices\Build-MicroservicesImages.ps1')
    } else {
        Push-Location (Join-Path $repositoryRoot 'apps')
        try { cargo build --manifest-path healops/server/Cargo.toml --locked --offline --features stage003-test-fixture --bin aiops-server --bin stage003-fixture }
        finally { Pop-Location }
    }
    if ($LASTEXITCODE -ne 0) { throw 'Rust test binaries failed to build.' }
    if (($Scenario -eq 'events' -or $IncludeAccessibility) -and -not (Test-Path -LiteralPath (Join-Path $harness 'node_modules\.bin\playwright.cmd'))) {
        Push-Location $harness
        try { pnpm install --frozen-lockfile; if ($LASTEXITCODE -ne 0) { throw 'Playwright dependencies failed to install.' } }
        finally { Pop-Location }
    }
    if ($Scenario -eq 'events' -or $IncludeAccessibility) {
        Push-Location $harness
        try { pnpm exec playwright install chromium; if ($LASTEXITCODE -ne 0) { throw 'Chromium installation failed.' } }
        finally { Pop-Location }
    }

    # Read environment locally without printing values. Restore every changed key in finally.
    foreach ($line in [IO.File]::ReadAllLines((Join-Path $repositoryRoot '.env'))) {
        if ($line -match '^([A-Za-z_][A-Za-z0-9_]*)=(.*)$') { Set-TestEnvironment $Matches[1] $Matches[2] }
    }
    Set-TestEnvironment 'AIOPS_POSTGRES_PORT' '55441'
    if ($Scenario -in @('signals', 'network')) { Set-TestEnvironment 'LAB_POSTGRES_PORT' '55442' }
    $dbPassword = [IO.File]::ReadAllText((Join-Path $repositoryRoot '.secrets\aiops-app-password')).TrimEnd()
    Set-TestEnvironment 'AIOPS_DATABASE_URL' ("postgres://aiops_app:" + [uri]::EscapeDataString($dbPassword) + '@127.0.0.1:55441/aiops_db?connect_timeout=3')
    Set-TestEnvironment 'AIOPS_SERVER_PORT' '8080'
    Set-TestEnvironment 'AIOPS_SERVER_ADDRESS' '127.0.0.1'
    Set-TestEnvironment 'AIOPS_DEVELOPMENT_INFERENCE_ENABLED' $(if ($Scenario -eq 'signals') { 'true' } else { 'false' })
    Set-TestEnvironment 'RUST_LOG' 'info'
    Set-TestEnvironment 'AIOPS_CORS_ALLOWED_ORIGINS' 'http://127.0.0.1:5173'
    Set-TestEnvironment 'AIOPS_BOOTSTRAP_SECRET_FILE' (Join-Path $repositoryRoot '.secrets\aiops-bootstrap-password')
    Set-TestEnvironment 'AIOPS_JWT_SIGNING_KEY_FILE' (Join-Path $repositoryRoot '.secrets\aiops-jwt-signing-key')
    Set-TestEnvironment 'AIOPS_E2E_USERNAME' ('stage003-' + [guid]::NewGuid().ToString('N').Substring(0, 12))
    Set-TestEnvironment 'AIOPS_E2E_PASSWORD' ([guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N'))
    Set-TestEnvironment 'AIOPS_E2E_INCIDENT_FLOW' '1'
    Set-TestEnvironment 'AIOPS_E2E_BASE_URL' 'http://127.0.0.1:5173'
    Set-TestEnvironment 'AIOPS_E2E_VIEWPORT_WIDTH' $(if ($Viewport -eq 'mobile') { '390' } else { '1440' })
    Set-TestEnvironment 'AIOPS_E2E_VIEWPORT_HEIGHT' $(if ($Viewport -eq 'mobile') { '844' } else { '1000' })
    $existing = docker ps -a --filter "label=com.docker.compose.project=$runId" --format '{{.ID}}'
    if ($existing) { throw 'The generated test Compose project already exists.' }
    $databaseCreated = $true
    [string[]]$databaseServices = if ($Scenario -eq 'network') { @('microservices-postgres') } else { @('aiops-postgres') }
    if ($Scenario -eq 'signals') { $databaseServices += 'microservices-postgres' }
    docker compose -p $runId --env-file .env --file compose.yaml up -d --wait @databaseServices
    if ($LASTEXITCODE -ne 0) { throw 'Disposable PostgreSQL failed to start.' }
    if ($Scenario -ne 'network') {
    Set-TestEnvironment 'AIOPS_STAGE003_TEST_DATABASE' '1'
    # Exercise migrations and atomic evidence before starting the monitor, which
    # would otherwise resolve these deliberately created fault fixtures.
    Push-Location (Join-Path $repositoryRoot 'apps')
    try { cargo test --manifest-path healops/server/Cargo.toml --locked --offline --test diagnosis_evidence_flow -- --ignored --nocapture }
    finally { Pop-Location }
    if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL diagnosis evidence integration failed.' }
    }

    if ($Scenario -in @('signals', 'network')) {
        foreach ($application in @('microservices-auth', 'microservices-products', 'microservices-orders')) {
            $existing = wsl.exe -d Ubuntu -- docker ps -a --filter "name=^/$application$containerSuffix`$" --format '{{.ID}}'
            if ($existing) { throw 'Refusing to replace an existing microservices test container.' }
        }
        $microservicesCreated = $true
        & (Join-Path $repositoryRoot 'scripts\microservices\Deploy-MicroservicesRootless.ps1') -PostgresPort 55442 -ContainerSuffix $containerSuffix -PortForwardStatePath $portForwardStatePath
        if ($Scenario -eq 'network') { $verdict = 'PASS'; return }
        Set-TestEnvironment 'AIOPS_OBSERVER_WSL_DISTRIBUTION' 'Ubuntu'
        Set-TestEnvironment 'AIOPS_OBSERVER_CONTAINER_SUFFIX' $containerSuffix
        $observer = Start-TestChild 'observer' (Join-Path $repositoryRoot 'apps\healops\server\target\debug\aiops-container-observer.exe') @() $repositoryRoot
        Wait-TestEndpoint 'http://127.0.0.1:9091/metrics' $observer
        $prometheusArguments = @("--config.file=$(Join-Path $repositoryRoot 'infrastructure\observability\prometheus\prometheus.yml')", "--storage.tsdb.path=$(Join-Path $outputDirectory 'prometheus-data')", '--storage.tsdb.retention.time=7d', '--web.listen-address=127.0.0.1:9090')
        $prometheus = Start-TestChild 'prometheus' $PrometheusExecutable $prometheusArguments $repositoryRoot
        Wait-TestEndpoint 'http://127.0.0.1:9090/-/ready' $prometheus
    } else {
        $fixture = Start-TestChild 'fixture' (Join-Path $repositoryRoot 'apps\healops\server\target\debug\stage003-fixture.exe') @() $repositoryRoot
        Wait-TestEndpoint 'http://127.0.0.1:9090/__test/health' $fixture
    }
    $api = Start-TestChild 'api' (Join-Path $repositoryRoot 'apps\healops\server\target\debug\aiops-server.exe') @() $repositoryRoot
    Wait-TestEndpoint 'http://127.0.0.1:8080/actuator/health' $api
    $bootstrapKey = [IO.File]::ReadAllText($env:AIOPS_BOOTSTRAP_SECRET_FILE).TrimEnd()
    $bootstrapBody = @{ username = $env:AIOPS_E2E_USERNAME; password = $env:AIOPS_E2E_PASSWORD } | ConvertTo-Json -Compress
    $bootstrapResult = Invoke-WebRequest -Method Post -Uri 'http://127.0.0.1:8080/api/v1/auth/bootstrap' `
        -Headers @{ 'X-AIOps-Bootstrap-Key' = $bootstrapKey } -ContentType 'application/json' -Body $bootstrapBody -SkipHttpErrorCheck
    if ($bootstrapResult.StatusCode -ne 201) { throw 'Disposable administrator bootstrap failed.' }
    if ($Scenario -eq 'signals') {
        Set-TestEnvironment 'AIOPS_STAGE003_REAL_SIGNALS' '1'
        Set-TestEnvironment 'LAB_E2E_USERNAME' ('signal-' + [guid]::NewGuid().ToString('N').Substring(0, 12))
        Set-TestEnvironment 'LAB_E2E_PASSWORD' ([guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N'))
        Set-TestEnvironment 'LAB_AUTH_BOOTSTRAP_SECRET_FILE' (Join-Path $repositoryRoot '.secrets\microservices-auth-bootstrap-key')
        Set-TestEnvironment 'AIOPS_STAGE003_SIGNAL_EVIDENCE_FILE' (Join-Path $outputDirectory 'signals.json')
        Push-Location (Join-Path $repositoryRoot 'apps')
        try { cargo test --manifest-path healops/server/Cargo.toml --locked --offline --features container-observer --test real_signal_sources -- --ignored --nocapture }
        finally { Pop-Location }
        if ($LASTEXITCODE -ne 0) { throw 'Real Prometheus signal integration failed.' }
        if ($IncludeAccessibility) {
            Set-TestEnvironment 'AIOPS_E2E_REAL_GRAPH' '1'
            $vite = Start-TestChild 'vite' (Get-Command node).Source @((Join-Path $repositoryRoot 'apps/healops/client/node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', '5173', '--strictPort') (Join-Path $repositoryRoot 'apps/healops/client')
            Wait-TestEndpoint 'http://127.0.0.1:5173' $vite
            Push-Location $harness
            try {
                $browserViewports = if ($Viewport -eq 'both') { @('desktop', 'mobile') } else { @($Viewport) }
                foreach ($browserViewport in $browserViewports) {
                    Set-TestEnvironment 'AIOPS_E2E_VIEWPORT_WIDTH' $(if ($browserViewport -eq 'mobile') { '390' } else { '1440' })
                    Set-TestEnvironment 'AIOPS_E2E_VIEWPORT_HEIGHT' $(if ($browserViewport -eq 'mobile') { '844' } else { '1000' })
                    Write-Output "Real graph viewport: $browserViewport"
                    pnpm exec playwright test specs/real-graph.spec.ts specs/accessibility.spec.ts
                    if ($LASTEXITCODE -ne 0) { throw 'Real graph/browser accessibility checks failed.' }
                }
            } finally { Pop-Location }
        }
    } else {
        $vite = Start-TestChild 'vite' (Get-Command node).Source @((Join-Path $repositoryRoot 'apps/healops/client/node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', '5173', '--strictPort') (Join-Path $repositoryRoot 'apps/healops/client')
        Wait-TestEndpoint 'http://127.0.0.1:5173' $vite
        Push-Location $harness
        try {
            $browserViewports = if ($Viewport -eq 'both') { @('desktop', 'mobile') } else { @($Viewport) }
            foreach ($browserViewport in $browserViewports) {
                Set-TestEnvironment 'AIOPS_E2E_VIEWPORT_WIDTH' $(if ($browserViewport -eq 'mobile') { '390' } else { '1440' })
                Set-TestEnvironment 'AIOPS_E2E_VIEWPORT_HEIGHT' $(if ($browserViewport -eq 'mobile') { '844' } else { '1000' })
                Write-Output "Browser viewport: $browserViewport"
                pnpm exec playwright test specs/incident-reconnect.spec.ts
                if ($LASTEXITCODE -ne 0) { throw 'Incident/reconnection browser test failed.' }
                if ($IncludeAccessibility) {
                    # The previous real monitor/DB scenario has persisted incidents;
                    # detail accessibility can now be exercised without invented DTOs.
                    pnpm exec playwright test specs/accessibility.spec.ts
                    if ($LASTEXITCODE -ne 0) { throw 'Browser accessibility checks failed.' }
                }
            }
        } finally { Pop-Location }
    }
    $verdict = 'PASS'
} finally {
    foreach ($child in $children) {
        if (-not $child.HasExited) { Stop-Process -Id $child.Id -Force -ErrorAction SilentlyContinue }
    }
    if ($microservicesCreated) {
        if (Test-Path -LiteralPath $portForwardStatePath) {
            $linuxRoot = (& wsl.exe -d Ubuntu -- wslpath -a $repositoryRoot.Replace('\', '/')).Trim()
            $linuxState = (& wsl.exe -d Ubuntu -- wslpath -a $portForwardStatePath.Replace('\', '/')).Trim()
            wsl.exe -d Ubuntu -- python3 "$linuxRoot/scripts/microservices/Manage-RootlessKitLoopbackPorts.py" --action Remove --repo-root $linuxRoot --state-path $linuxState "--container-suffix=$containerSuffix"
            if ($LASTEXITCODE -ne 0) { $cleanupFailed = $true; $verdict = 'FAIL'; Write-Warning 'Owned loopback forwarding cleanup failed.' }
        }
        foreach ($application in @('microservices-auth', 'microservices-products', 'microservices-orders')) {
            wsl.exe -d Ubuntu -- docker rm -f "$application$containerSuffix" | Out-Null
            if ($LASTEXITCODE -ne 0) { $cleanupFailed = $true; $verdict = 'FAIL'; Write-Warning 'Microservices test container cleanup failed.' }
        }
    }
    if ($databaseCreated) {
        docker compose -p $runId --env-file .env --file compose.yaml down --volumes --remove-orphans
        if ($LASTEXITCODE -ne 0) { $cleanupFailed = $true; $verdict = 'FAIL'; Write-Warning 'Disposable Compose cleanup failed.' }
    }
    foreach ($name in $environmentBackup.Keys) { [Environment]::SetEnvironmentVariable($name, $environmentBackup[$name], 'Process') }
    if (Test-Path -LiteralPath $outputDirectory) {
        @{ runId = $runId; verdict = $verdict; viewport = $Viewport; telemetry = $(if ($Scenario -eq 'signals') { 'real_local_services' } elseif ($Scenario -eq 'network') { 'network_setup_only' } else { 'synthetic_fixture' }); utc = [DateTimeOffset]::UtcNow.ToString('o') } |
            ConvertTo-Json | Set-Content -LiteralPath (Join-Path $outputDirectory 'result.json')
    }
    Pop-Location
    Write-Output "Stage003 $Scenario test: $verdict. Local evidence: $outputDirectory"
    if ($Scenario -eq 'network' -and $cleanupFailed) { throw 'Network setup resource cleanup failed.' }
}
if ($verdict -ne 'PASS') { throw 'The test run or its resource cleanup failed.' }
