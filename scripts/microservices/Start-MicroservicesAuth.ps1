[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot 'Start-MicroservicesAuthQuarkus.ps1')
if ($LASTEXITCODE -ne 0) {
    throw 'Microservices Auth Quarkus failed to start.'
}
