[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidateNotNullOrEmpty()]
    [string]$GrafanaExecutable,

    [ValidateRange(1, 65535)]
    [int]$Port = 3000,

    [ValidatePattern('^http://127\.0\.0\.1:\d{1,5}$')]
    [string]$PrometheusUrl = 'http://127.0.0.1:9090'
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path -LiteralPath $GrafanaExecutable -PathType Leaf)) {
    throw "Grafana executable not found: $GrafanaExecutable"
}

$executable = (Resolve-Path -LiteralPath $GrafanaExecutable).Path
$binDirectory = Split-Path -Parent $executable
$grafanaHome = Split-Path -Parent $binDirectory
$repositoryRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$dashboardFile = Join-Path $repositoryRoot 'infrastructure\observability\grafana\aiops-overview.json'
if (-not (Test-Path -LiteralPath $dashboardFile -PathType Leaf)) {
    throw "Grafana dashboard not found: $dashboardFile"
}

$appDataRoot = Join-Path $env:LOCALAPPDATA 'AIOps'
$dataRoot = Join-Path $appDataRoot 'grafana-data'
$logRoot = Join-Path $appDataRoot 'grafana-logs'
$pluginRoot = Join-Path $appDataRoot 'grafana-plugins'
$provisioningRoot = Join-Path $appDataRoot 'grafana-config\provisioning'
$alertingRoot = Join-Path $provisioningRoot 'alerting'
$datasourceRoot = Join-Path $provisioningRoot 'datasources'
$pluginProvisioningRoot = Join-Path $provisioningRoot 'plugins'
$dashboardProviderRoot = Join-Path $provisioningRoot 'dashboards'
$dashboardRoot = Join-Path $dataRoot 'provisioned-dashboards'
$adminPasswordFile = Join-Path $appDataRoot 'grafana-admin-password'
$consoleLog = Join-Path $logRoot 'grafana-console.log'

foreach ($directory in @(
        $dataRoot,
        $logRoot,
        $pluginRoot,
        $alertingRoot,
        $datasourceRoot,
        $pluginProvisioningRoot,
        $dashboardProviderRoot,
        $dashboardRoot)) {
    New-Item -ItemType Directory -Path $directory -Force | Out-Null
}

if (-not (Test-Path -LiteralPath $adminPasswordFile -PathType Leaf)) {
    $secretBytes = New-Object byte[] 48
    $generator = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $generator.GetBytes($secretBytes)
    }
    finally {
        $generator.Dispose()
    }

    $adminPassword = [Convert]::ToBase64String($secretBytes).TrimEnd('=').Replace('+', '-').Replace('/', '_')
    [System.IO.File]::WriteAllText(
        $adminPasswordFile,
        $adminPassword,
        [System.Text.UTF8Encoding]::new($false))
}

if ([string]::IsNullOrWhiteSpace([System.IO.File]::ReadAllText($adminPasswordFile))) {
    throw "Grafana admin password file is empty: $adminPasswordFile"
}

$datasourceConfiguration = @"
apiVersion: 1
datasources:
  - name: Prometheus
    uid: aiops-prometheus
    type: prometheus
    access: proxy
    url: $PrometheusUrl
    isDefault: true
    editable: true
    jsonData:
      timeInterval: 1s
"@
$dashboardPath = $dashboardRoot.Replace('\', '/')
$dashboardConfiguration = @"
apiVersion: 1
providers:
  - name: AIOps
    orgId: 1
    folder: AIOps
    type: file
    disableDeletion: true
    updateIntervalSeconds: 10
    allowUiUpdates: false
    options:
      path: '$dashboardPath'
"@

[System.IO.File]::WriteAllText(
    (Join-Path $datasourceRoot 'prometheus.yaml'),
    $datasourceConfiguration,
    [System.Text.UTF8Encoding]::new($false))
[System.IO.File]::WriteAllText(
    (Join-Path $dashboardProviderRoot 'aiops.yaml'),
    $dashboardConfiguration,
    [System.Text.UTF8Encoding]::new($false))
Copy-Item -LiteralPath $dashboardFile -Destination (Join-Path $dashboardRoot 'aiops-overview.json') -Force

$env:GF_SERVER_HTTP_ADDR = '127.0.0.1'
$env:GF_SERVER_HTTP_PORT = "$Port"
$env:GF_SECURITY_ADMIN_USER = 'admin'
$env:GF_SECURITY_ADMIN_PASSWORD = [System.IO.File]::ReadAllText($adminPasswordFile)
$env:GF_USERS_ALLOW_SIGN_UP = 'false'
$env:GF_AUTH_ANONYMOUS_ENABLED = 'false'
$env:GF_DASHBOARDS_MIN_REFRESH_INTERVAL = '1s'
$env:GF_PATHS_DATA = $dataRoot
$env:GF_PATHS_LOGS = $logRoot
$env:GF_PATHS_PLUGINS = $pluginRoot
$env:GF_PATHS_PROVISIONING = $provisioningRoot

$reset = [System.Diagnostics.ProcessStartInfo]::new()
$reset.FileName = $executable
$reset.Arguments = "cli --homepath `"$grafanaHome`" admin reset-admin-password --password-from-stdin"
$reset.WorkingDirectory = $grafanaHome
$reset.UseShellExecute = $false
$reset.RedirectStandardInput = $true
$reset.RedirectStandardOutput = $true
$reset.RedirectStandardError = $true
$reset.CreateNoWindow = $true
$resetProcess = [System.Diagnostics.Process]::Start($reset)
try {
    $resetProcess.StandardInput.WriteLine([System.IO.File]::ReadAllText($adminPasswordFile))
    $resetProcess.StandardInput.Close()
    $resetStdout = $resetProcess.StandardOutput.ReadToEnd()
    $resetStderr = $resetProcess.StandardError.ReadToEnd()
    $resetProcess.WaitForExit()
    if ($resetProcess.ExitCode -ne 0) {
        throw "Grafana admin password initialization failed: $($resetStderr.Trim()) $($resetStdout.Trim())"
    }
}
finally {
    $resetProcess.Dispose()
}

Write-Output "Starting Grafana on http://127.0.0.1:$Port; admin credentials are stored in $adminPasswordFile."
Push-Location $grafanaHome
try {
    & $executable server --homepath $grafanaHome *> $consoleLog
    if ($LASTEXITCODE -ne 0) {
        throw "Grafana exited with code $LASTEXITCODE. Inspect $consoleLog without sharing secrets."
    }
}
finally {
    Pop-Location
}
