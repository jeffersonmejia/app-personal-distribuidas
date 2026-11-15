param(
    [Parameter(Mandatory = $true)]
    [ValidateNotNullOrEmpty()]
    [string]$PrometheusExecutable
)

$ErrorActionPreference = 'Stop'

if (-not (Test-Path -LiteralPath $PrometheusExecutable -PathType Leaf)) {
    throw "Prometheus executable not found: $PrometheusExecutable"
}

$executable = (Resolve-Path -LiteralPath $PrometheusExecutable).Path
$config = Join-Path $PSScriptRoot '..\observabilidad\prometheus\prometheus.yml'
$storage = Join-Path $env:LOCALAPPDATA 'AIOps\prometheus'

if (-not (Test-Path -LiteralPath $config -PathType Leaf)) {
    throw "Prometheus configuration not found: $config"
}

New-Item -ItemType Directory -Path $storage -Force | Out-Null

& $executable `
    "--config.file=$config" `
    "--storage.tsdb.path=$storage" `
    '--storage.tsdb.retention.time=7d' `
    '--web.listen-address=127.0.0.1:9090'

if ($LASTEXITCODE -ne 0) {
    throw "Prometheus exited with code $LASTEXITCODE"
}
