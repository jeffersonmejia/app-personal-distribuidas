param(
    [Parameter(Mandatory = $true)]
    [ValidateNotNullOrEmpty()]
    [string]$PrometheusExecutable,

    [ValidateRange(1, 65535)]
    [int]$AioPsPort = 8080
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path -LiteralPath $PrometheusExecutable -PathType Leaf)) {
    throw "Prometheus executable not found: $PrometheusExecutable"
}

$executable = (Resolve-Path -LiteralPath $PrometheusExecutable).Path
$repositoryRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$config = Join-Path $repositoryRoot 'infrastructure\observability\prometheus\prometheus.yml'
$storage = Join-Path $env:LOCALAPPDATA 'AIOps\prometheus'

if (-not (Test-Path -LiteralPath $config -PathType Leaf)) {
    throw "Prometheus configuration not found: $config"
}

New-Item -ItemType Directory -Path $storage -Force | Out-Null
$runtimeConfig = Join-Path $storage 'prometheus.yml'
$configContent = [System.IO.File]::ReadAllText((Resolve-Path -LiteralPath $config).Path)
$defaultTarget = '127.0.0.1:8080'
if (-not $configContent.Contains($defaultTarget)) {
    throw "Prometheus configuration does not contain the expected default target: $defaultTarget"
}
$configContent = $configContent.Replace($defaultTarget, "127.0.0.1:$AioPsPort")
[System.IO.File]::WriteAllText($runtimeConfig, $configContent, [System.Text.UTF8Encoding]::new($false))

& $executable `
    "--config.file=$runtimeConfig" `
    "--storage.tsdb.path=$storage" `
    '--storage.tsdb.retention.time=7d' `
    '--web.listen-address=127.0.0.1:9090'

if ($LASTEXITCODE -ne 0) {
    throw "Prometheus exited with code $LASTEXITCODE"
}
