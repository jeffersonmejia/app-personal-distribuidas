[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot 'Start-LaboratoryAuthQuarkus.ps1')
if ($LASTEXITCODE -ne 0) {
    throw 'Laboratory Auth Quarkus failed to start.'
}
