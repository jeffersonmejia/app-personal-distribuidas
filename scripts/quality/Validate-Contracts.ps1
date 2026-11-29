[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$repositoryRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$contractRoots = @(
    (Join-Path $repositoryRoot 'apps\healops\contracts'),
    (Join-Path $repositoryRoot 'apps\workloads\microservices')
)
$openApiPaths = @(Get-ChildItem -LiteralPath $contractRoots -Filter '*.yaml' -File -Recurse |
    Select-Object -ExpandProperty FullName)
if ($openApiPaths.Count -eq 0) {
    throw 'No OpenAPI contract files were found.'
}

Push-Location $repositoryRoot
try {
    foreach ($openApiPath in $openApiPaths) {
        Write-Output "Validating $openApiPath..."
        pnpm dlx @redocly/cli@2.78.0 lint $openApiPath
        if ($LASTEXITCODE -ne 0) {
            throw "OpenAPI validation failed for '$openApiPath'."
        }
    }
}
finally {
    Pop-Location
}
