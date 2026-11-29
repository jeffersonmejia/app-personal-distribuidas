[CmdletBinding()]
param([string]$WslDistribution = 'Ubuntu')

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..\..')).Path
$secretDir = Join-Path $root '.secrets'
$required = @('products-db-password', 'microservices-auth-public-key.pem')
foreach ($name in $required) {
    if (-not (Test-Path -LiteralPath (Join-Path $secretDir $name) -PathType Leaf)) { throw "Missing local secret '$name'." }
}
$keyPath = Join-Path $secretDir 'products-evaluation-key'
if (-not (Test-Path -LiteralPath $keyPath -PathType Leaf)) {
    $bytes = New-Object byte[] 48
    $generator = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $generator.GetBytes($bytes) }
    finally { $generator.Dispose() }
    $value = [Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_')
    [System.IO.File]::WriteAllText($keyPath, $value, [System.Text.UTF8Encoding]::new($false))
}

$inspect = (& wsl.exe -d $WslDistribution -- docker inspect --format '{{.Config.Image}} {{.HostConfig.NetworkMode}}' microservices-products).Trim()
if ($LASTEXITCODE -ne 0 -or $inspect -ne 'app-personal-distribuidas/microservices-products:local host') {
    throw 'Refusing to replace microservices-products because its image or network mode differs from the expected rootless deployment.'
}
$repositoryPath = (& wsl.exe -d $WslDistribution -- wslpath -a $root.Replace('\', '/')).Trim()
$tempScript = Join-Path $env:TEMP ("stage002-product-evaluation-$([guid]::NewGuid().ToString('N')).sh")
$bash = @'
set -euo pipefail
secret_dir="$1/.secrets"
docker stop --time 20 microservices-products >/dev/null
docker rm microservices-products >/dev/null
docker run -d --name microservices-products --network host --restart unless-stopped \
  --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m --cpus=0.5 --memory=512m --pids-limit=128 \
  --security-opt no-new-privileges:true --log-opt max-size=10m --log-opt max-file=3 \
  --mount "type=bind,source=$secret_dir/products-db-password,target=/run/secrets/spring.datasource.password,readonly" \
  --mount "type=bind,source=$secret_dir/microservices-auth-public-key.pem,target=/run/secrets/microservices-auth-public-key.pem,readonly" \
  --mount "type=bind,source=$secret_dir/products-evaluation-key,target=/run/secrets/products-evaluation-key,readonly" \
  -e LAB_PRODUCTS_DB_URL='jdbc:postgresql://127.0.0.1:55436/products_db?connectTimeout=3&socketTimeout=5' \
  -e LAB_PRODUCTS_DB_USERNAME=products_service -e LAB_PRODUCTS_JWT_PUBLIC_KEY_FILE=/run/secrets/microservices-auth-public-key.pem \
  -e LAB_PRODUCTS_CORS_ALLOWED_ORIGINS='http://localhost:5173,http://127.0.0.1:5173' \
  -e LAB_PRODUCTS_FAULT_INJECTION_ENABLED=true -e SPRING_PROFILES_ACTIVE=evaluation \
  app-personal-distribuidas/microservices-products:local --server.address=127.0.0.1
for attempt in $(seq 1 60); do
  if docker exec microservices-products curl --silent --fail http://127.0.0.1:18082/actuator/health/readiness >/dev/null; then
    docker ps --filter name=microservices-products --format '{{.Names}} {{.Status}}'
    exit 0
  fi
  sleep 1
done
docker logs --tail 60 microservices-products
exit 1
'@
Set-Content -LiteralPath $tempScript -Value $bash -Encoding ascii
try {
    $linuxScript = (& wsl.exe -d $WslDistribution -- wslpath -a $tempScript.Replace('\', '/')).Trim()
    & wsl.exe -d $WslDistribution -- bash $linuxScript $repositoryPath
    if ($LASTEXITCODE -ne 0) { throw 'Could not restart the Products service in evaluation mode.' }
}
finally { Remove-Item -LiteralPath $tempScript -Force -ErrorAction SilentlyContinue }
