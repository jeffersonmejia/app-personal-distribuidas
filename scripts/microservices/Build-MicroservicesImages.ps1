[CmdletBinding()]
param(
    [string]$WslDistribution = 'Ubuntu'
)

$ErrorActionPreference = 'Stop'
$repositoryRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$imageSpecs = @(
    @{ Module = 'auth'; Image = 'app-personal-distribuidas/microservices-auth:local'; Quarkus = $true },
    @{ Module = 'products'; Image = 'app-personal-distribuidas/microservices-products:local'; Quarkus = $false },
    @{ Module = 'orders'; Image = 'app-personal-distribuidas/microservices-orders:local'; Quarkus = $false }
)

$rootlessOptions = & wsl.exe -d $WslDistribution -- bash -lc 'docker info --format "{{json .SecurityOptions}}"'
if ($LASTEXITCODE -ne 0 -or ($rootlessOptions -join "`n") -notmatch 'rootless') {
    throw "Docker Engine rootless is unavailable in WSL distribution '$WslDistribution'."
}

foreach ($spec in $imageSpecs) {
    $servicePath = Join-Path $repositoryRoot "apps\workloads\microservices\$($spec.Module)"
    if ($spec.Quarkus) {
        $packagedRunner = Join-Path $servicePath 'target\quarkus-app\quarkus-run.jar'
        if (-not (Test-Path -LiteralPath $packagedRunner -PathType Leaf)) {
            throw 'Missing packaged Quarkus app for Auth. Run .\apps\mvnw.cmd -f apps\workloads\microservices\auth\pom.xml package first.'
        }
    } else {
        $jar = Get-ChildItem -LiteralPath (Join-Path $servicePath 'target') -Filter '*.jar' |
            Where-Object { $_.Name -notlike '*.jar.original' } |
            Select-Object -First 1
        if (-not $jar) {
            throw "Missing packaged JAR for apps/workloads/microservices/$($spec.Module). Run .\apps\mvnw.cmd -f apps\pom.xml -q -pl workloads\microservices\$($spec.Module) -am package first."
        }
    }

    $wslpathInput = $servicePath.Replace('\', '/')
    $linuxServicePath = (& wsl.exe -d $WslDistribution -- wslpath -a $wslpathInput | Select-Object -Last 1).Trim()
    if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($linuxServicePath)) {
        throw "Could not map the apps/workloads/microservices/$($spec.Module) build context into WSL."
    }

    & wsl.exe -d $WslDistribution -- docker build `
        --file "$linuxServicePath/Dockerfile" `
        --tag $spec.Image `
        "$linuxServicePath"
    if ($LASTEXITCODE -ne 0) {
        throw "Failed to build image '$($spec.Image)' in the rootless WSL Engine."
    }
}

Write-Output 'Built the Quarkus Auth and Spring Boot Products/Pedidos images in the rootless WSL Engine.'
