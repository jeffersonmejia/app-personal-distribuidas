[CmdletBinding()]
param(
    [string]$WslDistribution = 'Ubuntu'
)

$ErrorActionPreference = 'Stop'
$repositoryRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$imageSpecs = @(
    @{ Module = 'auth'; Image = 'app-personal-distribuidas/laboratory-auth:local' },
    @{ Module = 'productos'; Image = 'app-personal-distribuidas/laboratory-products:local' },
    @{ Module = 'pedidos'; Image = 'app-personal-distribuidas/laboratory-orders:local' }
)

$rootlessOptions = & wsl.exe -d $WslDistribution -- bash -lc 'docker info --format "{{json .SecurityOptions}}"'
if ($LASTEXITCODE -ne 0 -or ($rootlessOptions -join "`n") -notmatch 'rootless') {
    throw "Docker Engine rootless is unavailable in WSL distribution '$WslDistribution'."
}

foreach ($spec in $imageSpecs) {
    $servicePath = Join-Path $repositoryRoot "apps\laboratorio\$($spec.Module)"
    $jar = Get-ChildItem -LiteralPath (Join-Path $servicePath 'target') -Filter '*.jar' |
        Where-Object { $_.Name -notlike '*.jar.original' } |
        Select-Object -First 1
    if (-not $jar) {
        throw "Missing packaged JAR for apps/laboratorio/$($spec.Module). Run .\mvnw.cmd -q -pl apps\laboratorio\$($spec.Module) -am package first."
    }

    $wslpathInput = $servicePath.Replace('\', '/')
    $linuxServicePath = (& wsl.exe -d $WslDistribution -- wslpath -a $wslpathInput | Select-Object -Last 1).Trim()
    if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($linuxServicePath)) {
        throw "Could not map the apps/laboratorio/$($spec.Module) build context into WSL."
    }

    & wsl.exe -d $WslDistribution -- docker build `
        --file "$linuxServicePath/Dockerfile" `
        --tag $spec.Image `
        "$linuxServicePath"
    if ($LASTEXITCODE -ne 0) {
        throw "Failed to build image '$($spec.Image)' in the rootless WSL Engine."
    }
}

Write-Output 'Built all three Laboratory service images in the rootless WSL Engine.'
