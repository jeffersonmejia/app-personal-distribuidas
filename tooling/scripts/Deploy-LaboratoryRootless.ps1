[CmdletBinding()]
param(
    [string]$WslDistribution = 'Ubuntu',
    [ValidateRange(1024, 65535)]
    [int]$PostgresPort = 55436,
    [ValidatePattern('^$|^-[a-z0-9-]{1,24}$')]
    [string]$ContainerSuffix = '',
    [switch]$EnableEvaluationFaults
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$secretDir = Join-Path $root '.secrets'
$secrets = @(
    'auth-db-password', 'products-db-password', 'orders-db-password',
    'laboratory-auth-bootstrap-key', 'laboratory-auth-private-key.pem',
    'laboratory-auth-public-key.pem'
)
foreach ($name in $secrets) {
    if (-not (Test-Path -LiteralPath (Join-Path $secretDir $name) -PathType Leaf)) {
        throw "Missing required local secret '$name'."
    }
}
if ($EnableEvaluationFaults) {
    $evaluationKeyPath = Join-Path $secretDir 'products-evaluation-key'
    if (-not (Test-Path -LiteralPath $evaluationKeyPath -PathType Leaf)) {
        $bytes = New-Object byte[] 48
        $generator = [System.Security.Cryptography.RandomNumberGenerator]::Create()
        try { $generator.GetBytes($bytes) }
        finally { $generator.Dispose() }
        $value = [Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_')
        [System.IO.File]::WriteAllText($evaluationKeyPath, $value, [System.Text.UTF8Encoding]::new($false))
    }
}

$security = (& wsl.exe -d $WslDistribution -- bash -lc 'docker info --format "{{json .SecurityOptions}}"') -join "`n"
if ($LASTEXITCODE -ne 0 -or $security -notmatch 'rootless') {
    throw "Docker Engine rootless is unavailable in '$WslDistribution'."
}
$repositoryPath = (& wsl.exe -d $WslDistribution -- wslpath -a $root.Replace('\', '/')).Trim()
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($repositoryPath)) { throw 'Could not map repository into WSL.' }
$scriptPath = "$repositoryPath/tooling/scripts/deploy-laboratory-rootless.sh"
$bash = @'
set -euo pipefail
secret_dir="$1/.secrets"
evaluation_faults="$2"
suffix="$3"
auth_name="laboratory-auth${suffix}"
products_name="laboratory-products${suffix}"
orders_name="laboratory-orders${suffix}"
for name in "$auth_name" "$products_name" "$orders_name"; do
  if docker container inspect "$name" >/dev/null 2>&1; then
    echo "Refusing to replace existing container: $name" >&2
    exit 2
  fi
done
docker run -d --name "$auth_name" --network host --restart unless-stopped \
  --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m --cpus=0.5 --memory=512m --pids-limit=128 \
  --security-opt no-new-privileges:true --log-opt max-size=10m --log-opt max-file=3 \
  --mount "type=bind,source=$secret_dir/auth-db-password,target=/run/secrets/spring.datasource.password,readonly" \
  --mount "type=bind,source=$secret_dir/laboratory-auth-bootstrap-key,target=/run/secrets/laboratory-auth-bootstrap-key,readonly" \
  --mount "type=bind,source=$secret_dir/laboratory-auth-private-key.pem,target=/run/secrets/laboratory-auth-private-key.pem,readonly" \
  --mount "type=bind,source=$secret_dir/laboratory-auth-public-key.pem,target=/run/secrets/laboratory-auth-public-key.pem,readonly" \
  -e LAB_AUTH_DB_URL='jdbc:postgresql://127.0.0.1:55436/auth_db?connectTimeout=3&socketTimeout=5' \
  -e LAB_AUTH_DB_USERNAME=auth_service -e LAB_AUTH_BOOTSTRAP_SECRET_FILE=/run/secrets/laboratory-auth-bootstrap-key \
  -e LAB_AUTH_JWT_PRIVATE_KEY_FILE=/run/secrets/laboratory-auth-private-key.pem \
  -e LAB_AUTH_JWT_PUBLIC_KEY_FILE=/run/secrets/laboratory-auth-public-key.pem \
  -e LAB_AUTH_CORS_ALLOWED_ORIGINS='http://localhost:5173,http://127.0.0.1:5173' \
  app-personal-distribuidas/laboratory-auth:local --server.address=127.0.0.1
evaluation_args=()
if [ "$evaluation_faults" = "1" ]; then
  evaluation_args+=(--mount "type=bind,source=$secret_dir/products-evaluation-key,target=/run/secrets/products-evaluation-key,readonly")
  evaluation_args+=(-e SPRING_PROFILES_ACTIVE=evaluation -e LAB_PRODUCTS_FAULT_INJECTION_ENABLED=true)
fi
docker run -d --name "$products_name" --network host --restart unless-stopped \
  --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m --cpus=0.5 --memory=512m --pids-limit=128 \
  --security-opt no-new-privileges:true --log-opt max-size=10m --log-opt max-file=3 \
  --mount "type=bind,source=$secret_dir/products-db-password,target=/run/secrets/spring.datasource.password,readonly" \
  --mount "type=bind,source=$secret_dir/laboratory-auth-public-key.pem,target=/run/secrets/laboratory-auth-public-key.pem,readonly" \
  -e LAB_PRODUCTS_DB_URL='jdbc:postgresql://127.0.0.1:55436/products_db?connectTimeout=3&socketTimeout=5' \
  -e LAB_PRODUCTS_DB_USERNAME=products_service -e LAB_PRODUCTS_JWT_PUBLIC_KEY_FILE=/run/secrets/laboratory-auth-public-key.pem \
  -e LAB_PRODUCTS_CORS_ALLOWED_ORIGINS='http://localhost:5173,http://127.0.0.1:5173' \
  "${evaluation_args[@]}" \
  app-personal-distribuidas/laboratory-products:local --server.address=127.0.0.1
docker run -d --name "$orders_name" --network host --restart unless-stopped \
  --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m --cpus=0.5 --memory=512m --pids-limit=128 \
  --security-opt no-new-privileges:true --log-opt max-size=10m --log-opt max-file=3 \
  --mount "type=bind,source=$secret_dir/orders-db-password,target=/run/secrets/spring.datasource.password,readonly" \
  --mount "type=bind,source=$secret_dir/laboratory-auth-public-key.pem,target=/run/secrets/laboratory-auth-public-key.pem,readonly" \
  -e LAB_ORDERS_DB_URL='jdbc:postgresql://127.0.0.1:55436/orders_db?connectTimeout=3&socketTimeout=5' \
  -e LAB_ORDERS_DB_USERNAME=orders_service -e LAB_ORDERS_JWT_PUBLIC_KEY_FILE=/run/secrets/laboratory-auth-public-key.pem \
  -e LAB_ORDERS_PRODUCTS_BASE_URL=http://127.0.0.1:18082 \
  -e LAB_ORDERS_CORS_ALLOWED_ORIGINS='http://localhost:5173,http://127.0.0.1:5173' \
  app-personal-distribuidas/laboratory-orders:local --server.address=127.0.0.1
for port in 18081 18082 18083; do
  case "$port" in
    18081) name="$auth_name" ;;
    18082) name="$products_name" ;;
    18083) name="$orders_name" ;;
  esac
  for attempt in $(seq 1 60); do
    if docker exec "$name" curl --silent --fail "http://127.0.0.1:$port/actuator/health/readiness" >/dev/null; then break; fi
    sleep 1
  done
  docker exec "$name" curl --silent --show-error --fail "http://127.0.0.1:$port/actuator/health/readiness" >/dev/null || exit 1
done
docker ps --filter name=laboratory- --format 'table {{.Names}}\t{{.Status}}'
'@
$bash = $bash.Replace('127.0.0.1:55436', "127.0.0.1:$PostgresPort")
$bashPath = "$repositoryPath/tooling/scripts/deploy-laboratory-rootless.sh"
$temporaryBash = Join-Path $env:TEMP 'deploy-laboratory-rootless.sh'
[System.IO.File]::WriteAllText(
    $temporaryBash,
    $bash.Replace("`r`n", "`n"),
    [System.Text.Encoding]::ASCII)
try {
    $linuxTemp = (& wsl.exe -d $WslDistribution -- wslpath -a $temporaryBash.Replace('\', '/')).Trim()
    $evaluationArgument = if ($EnableEvaluationFaults) { '1' } else { '0' }
    & wsl.exe -d $WslDistribution -- bash $linuxTemp $repositoryPath $evaluationArgument $ContainerSuffix
    if ($LASTEXITCODE -ne 0) { throw 'Rootless Laboratory deployment failed.' }
}
finally { Remove-Item -LiteralPath $temporaryBash -Force -ErrorAction SilentlyContinue }
