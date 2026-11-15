[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$repositoryRoot = Split-Path -Parent $PSScriptRoot
$openApiPath = Join-Path $repositoryRoot 'aiops\contracts\v1\openapi.yaml'

Push-Location $repositoryRoot
try {
    npx --yes @redocly/cli@2.78.0 lint $openApiPath
    if ($LASTEXITCODE -ne 0) {
        throw 'OpenAPI validation failed.'
    }
}
finally {
    Pop-Location
}
