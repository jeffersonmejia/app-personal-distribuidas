[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$repositoryRoot = Split-Path -Parent $PSScriptRoot
$contractRoots = @(
    (Join-Path $repositoryRoot 'aiops\contracts'),
    (Join-Path $repositoryRoot 'laboratorio')
)
$openApiPaths = @(Get-ChildItem -LiteralPath $contractRoots -Filter 'openapi.yaml' -File -Recurse |
    Select-Object -ExpandProperty FullName)
if ($openApiPaths.Count -eq 0) {
    throw 'No OpenAPI contract files were found.'
}

Push-Location $repositoryRoot
try {
    foreach ($openApiPath in $openApiPaths) {
        Write-Output "Validating $openApiPath..."
        npx --yes @redocly/cli@2.78.0 lint $openApiPath
        if ($LASTEXITCODE -ne 0) {
            throw "OpenAPI validation failed for '$openApiPath'."
        }
    }
}
finally {
    Pop-Location
}
