[CmdletBinding()]
param([ValidateSet('desktop', 'mobile')][string]$Viewport = 'desktop')

$ErrorActionPreference = 'Stop'
$repositoryRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$runId = 'stage003-e2e-' + [DateTimeOffset]::UtcNow.ToString('yyyyMMddHHmmss') + '-' + [guid]::NewGuid().ToString('N').Substring(0, 8)
$outputDirectory = Join-Path $repositoryRoot "apps\ml\runs\temp\$runId"
$harness = Join-Path $repositoryRoot 'quality\tests\integration\aiops-client-e2e'
$environmentBackup = @{}
$children = [Collections.Generic.List[System.Diagnostics.Process]]::new()
$databaseCreated = $false
$verdict = 'FAIL'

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
    foreach ($port in @(8080, 9090, 5173, 55441)) {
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
    cargo build --manifest-path apps/aiops/server/Cargo.toml --locked --offline --features stage003-test-fixture --bin aiops-server --bin stage003-fixture
    if ($LASTEXITCODE -ne 0) { throw 'Rust test binaries failed to build.' }
    if (-not (Test-Path -LiteralPath (Join-Path $harness 'node_modules\.bin\playwright.cmd'))) {
        Push-Location $harness
        try { npm ci; if ($LASTEXITCODE -ne 0) { throw 'Playwright dependencies failed to install.' } }
        finally { Pop-Location }
    }
    Push-Location $harness
    try { npx playwright install chromium; if ($LASTEXITCODE -ne 0) { throw 'Chromium installation failed.' } }
    finally { Pop-Location }

    # Read environment locally without printing values. Restore every changed key in finally.
    foreach ($line in [IO.File]::ReadAllLines((Join-Path $repositoryRoot '.env'))) {
        if ($line -match '^([A-Za-z_][A-Za-z0-9_]*)=(.*)$') { Set-TestEnvironment $Matches[1] $Matches[2] }
    }
    Set-TestEnvironment 'AIOPS_POSTGRES_PORT' '55441'
    $dbPassword = [IO.File]::ReadAllText((Join-Path $repositoryRoot '.secrets\aiops-app-password')).TrimEnd()
    Set-TestEnvironment 'AIOPS_DATABASE_URL' ("postgres://aiops_app:" + [uri]::EscapeDataString($dbPassword) + '@127.0.0.1:55441/aiops_db?connect_timeout=3')
    Set-TestEnvironment 'AIOPS_SERVER_PORT' '8080'
    Set-TestEnvironment 'AIOPS_SERVER_ADDRESS' '127.0.0.1'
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
    docker compose -p $runId --env-file .env --file compose.yaml up -d --wait aiops-postgres
    if ($LASTEXITCODE -ne 0) { throw 'Disposable PostgreSQL failed to start.' }

    $fixture = Start-TestChild 'fixture' (Join-Path $repositoryRoot 'apps\aiops\server\target\debug\stage003-fixture.exe') @() $repositoryRoot
    Wait-TestEndpoint 'http://127.0.0.1:9090/__test/health' $fixture
    $api = Start-TestChild 'api' (Join-Path $repositoryRoot 'apps\aiops\server\target\debug\aiops-server.exe') @() $repositoryRoot
    Wait-TestEndpoint 'http://127.0.0.1:8080/actuator/health' $api
    $bootstrapKey = [IO.File]::ReadAllText($env:AIOPS_BOOTSTRAP_SECRET_FILE).TrimEnd()
    $bootstrapBody = @{ username = $env:AIOPS_E2E_USERNAME; password = $env:AIOPS_E2E_PASSWORD } | ConvertTo-Json -Compress
    $bootstrapResult = Invoke-WebRequest -Method Post -Uri 'http://127.0.0.1:8080/api/v1/auth/bootstrap' `
        -Headers @{ 'X-AIOps-Bootstrap-Key' = $bootstrapKey } -ContentType 'application/json' -Body $bootstrapBody -SkipHttpErrorCheck
    if ($bootstrapResult.StatusCode -ne 201) { throw 'Disposable administrator bootstrap failed.' }
    $vite = Start-TestChild 'vite' (Get-Command node).Source @((Join-Path $repositoryRoot 'apps/aiops/client/node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', '5173', '--strictPort') (Join-Path $repositoryRoot 'apps/aiops/client')
    Wait-TestEndpoint 'http://127.0.0.1:5173' $vite
    Push-Location $harness
    try {
        # Run the event scenario alone: the old empty-history smoke assumes no incidents.
        npx playwright test specs/incident-reconnect.spec.ts
        if ($LASTEXITCODE -ne 0) { throw 'Incident/reconnection browser test failed.' }
    } finally { Pop-Location }
    $verdict = 'PASS'
} finally {
    foreach ($child in $children) {
        if (-not $child.HasExited) { Stop-Process -Id $child.Id -Force -ErrorAction SilentlyContinue }
    }
    if ($databaseCreated) {
        docker compose -p $runId --env-file .env --file compose.yaml down --volumes --remove-orphans
        if ($LASTEXITCODE -ne 0) { $verdict = 'FAIL'; Write-Warning 'Disposable Compose cleanup failed.' }
    }
    foreach ($name in $environmentBackup.Keys) { [Environment]::SetEnvironmentVariable($name, $environmentBackup[$name], 'Process') }
    if (Test-Path -LiteralPath $outputDirectory) {
        @{ runId = $runId; verdict = $verdict; viewport = $Viewport; telemetry = 'synthetic_fixture'; utc = [DateTimeOffset]::UtcNow.ToString('o') } |
            ConvertTo-Json | Set-Content -LiteralPath (Join-Path $outputDirectory 'result.json')
    }
    Pop-Location
    Write-Output "Stage003 browser test: $verdict. Local evidence: $outputDirectory"
}
if ($verdict -ne 'PASS') { throw 'The test run or its resource cleanup failed.' }
