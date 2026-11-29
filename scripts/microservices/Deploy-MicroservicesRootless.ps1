[CmdletBinding()]
param(
    [string]$WslDistribution = 'Ubuntu',
    [ValidateRange(1024, 65535)]
    [int]$PostgresPort = 55436,
    [ValidatePattern('^$|^-[a-z0-9-]{1,24}$')]
    [string]$ContainerSuffix = '',
    [string]$PortForwardStatePath,
    [switch]$EnableEvaluationFaults
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$runTempRoot = [System.IO.Path]::GetFullPath((Join-Path $root 'apps\workloads\ml\runs\temp'))
if ([string]::IsNullOrWhiteSpace($PortForwardStatePath)) {
    $PortForwardStatePath = Join-Path $runTempRoot 'rootlesskit-loopback-ports.json'
}
$PortForwardStatePath = [System.IO.Path]::GetFullPath($PortForwardStatePath)
$relativePortState = [System.IO.Path]::GetRelativePath($runTempRoot, $PortForwardStatePath)
if ($relativePortState -eq '.' -or $relativePortState.StartsWith('..' + [System.IO.Path]::DirectorySeparatorChar) -or [System.IO.Path]::IsPathRooted($relativePortState)) {
    throw 'Port forwarding state must stay under apps/workloads/ml/runs/temp.'
}
New-Item -ItemType Directory -Path ([System.IO.Path]::GetDirectoryName($PortForwardStatePath)) -Force | Out-Null
if (Test-Path -LiteralPath $PortForwardStatePath) {
    throw 'Port forwarding ownership state already exists; refusing to reuse mappings from an earlier run.'
}
$secretDir = Join-Path $root '.secrets'
$secrets = @(
    'auth-db-password', 'products-db-password', 'orders-db-password',
    'microservices-auth-bootstrap-key', 'microservices-auth-private-key.pem',
    'microservices-auth-public-key.pem'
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
$helperPath = Join-Path $PSScriptRoot 'Manage-RootlessKitLoopbackPorts.py'
if (-not (Test-Path -LiteralPath $helperPath -PathType Leaf)) { throw 'RootlessKit loopback helper is missing.' }
$linuxHelperPath = (& wsl.exe -d $WslDistribution -- wslpath -a $helperPath.Replace('\', '/')).Trim()
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($linuxHelperPath)) { throw 'Could not map the RootlessKit loopback helper into WSL.' }
$linuxPortStatePath = (& wsl.exe -d $WslDistribution -- wslpath -a $PortForwardStatePath.Replace('\', '/')).Trim()
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($linuxPortStatePath)) { throw 'Could not map the RootlessKit port state into WSL.' }
$containerStatePath = Join-Path $runTempRoot "microservices-containers-$([guid]::NewGuid().ToString('N')).txt"
$linuxContainerStatePath = (& wsl.exe -d $WslDistribution -- wslpath -a $containerStatePath.Replace('\', '/')).Trim()
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($linuxContainerStatePath)) { throw 'Could not map the container ownership state into WSL.' }
$bash = @'
set -euo pipefail
secret_dir="$1/.secrets"
evaluation_faults="$2"
suffix="$3"
container_state="$4"
auth_name="microservices-auth${suffix}"
products_name="microservices-products${suffix}"
orders_name="microservices-orders${suffix}"
created_names=()
created_ids=()
deployment_succeeded=0
cleanup_on_failure() {
  if [ "$deployment_succeeded" != "1" ]; then
    for index in "${!created_names[@]}"; do
      name="${created_names[$index]}"
      expected_id="${created_ids[$index]}"
      current_id=$(docker container inspect --format '{{.Id}}' "$name" 2>/dev/null || true)
      if [ "$current_id" = "$expected_id" ] && [[ "$expected_id" =~ ^[0-9a-f]{64}$ ]]; then
        docker container rm --force "$expected_id" >/dev/null 2>&1 || true
      fi
    done
  fi
}
trap cleanup_on_failure EXIT
for name in "$auth_name" "$products_name" "$orders_name"; do
  if docker container inspect "$name" >/dev/null 2>&1; then
    echo "Refusing to replace existing container: $name" >&2
    exit 2
  fi
done
occupied_listeners=$(ss -H -lnt | awk '$4 ~ /:(18081|18082|18083)$/ { print }')
if [ -n "$occupied_listeners" ]; then
  echo "Refusing deployment: parent network namespace already has a listener on a microservices service port:" >&2
  printf '%s\n' "$occupied_listeners" >&2
  exit 3
fi
auth_id=$(docker run -d --name "$auth_name" --network host --restart unless-stopped \
  --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m --cpus=0.5 --memory=512m --pids-limit=128 \
  --security-opt no-new-privileges:true --log-opt max-size=10m --log-opt max-file=3 \
  -e JAVA_TOOL_OPTIONS=-Djava.net.preferIPv4Stack=true \
  --mount "type=bind,source=$secret_dir/auth-db-password,target=/run/secrets/spring.datasource.password,readonly" \
  --mount "type=bind,source=$secret_dir/microservices-auth-bootstrap-key,target=/run/secrets/microservices-auth-bootstrap-key,readonly" \
  --mount "type=bind,source=$secret_dir/microservices-auth-private-key.pem,target=/run/secrets/microservices-auth-private-key.pem,readonly" \
  --mount "type=bind,source=$secret_dir/microservices-auth-public-key.pem,target=/run/secrets/microservices-auth-public-key.pem,readonly" \
  -e LAB_AUTH_DB_URL='jdbc:postgresql://127.0.0.1:55436/auth_db?connectTimeout=3&socketTimeout=5' \
  -e LAB_AUTH_DB_USERNAME=auth_service -e LAB_AUTH_DB_PASSWORD_FILE=/run/secrets/spring.datasource.password \
  -e LAB_AUTH_BOOTSTRAP_SECRET_FILE=/run/secrets/microservices-auth-bootstrap-key \
  -e LAB_AUTH_JWT_PRIVATE_KEY_FILE=/run/secrets/microservices-auth-private-key.pem \
  -e LAB_AUTH_JWT_PUBLIC_KEY_FILE=/run/secrets/microservices-auth-public-key.pem \
  -e LAB_AUTH_JWT_PUBLIC_KEY_LOCATION=file:/run/secrets/microservices-auth-public-key.pem \
  -e LAB_AUTH_QUARKUS_SERVER_ADDRESS=127.0.0.1 -e LAB_AUTH_QUARKUS_SERVER_PORT=18081 \
  -e LAB_AUTH_CORS_ALLOWED_ORIGINS='http://localhost:5173,http://127.0.0.1:5173' \
  app-personal-distribuidas/microservices-auth:local)
created_names+=("$auth_name")
created_ids+=("$auth_id")
evaluation_args=()
if [ "$evaluation_faults" = "1" ]; then
  evaluation_args+=(--mount "type=bind,source=$secret_dir/products-evaluation-key,target=/run/secrets/products-evaluation-key,readonly")
  evaluation_args+=(-e SPRING_PROFILES_ACTIVE=evaluation -e LAB_PRODUCTS_FAULT_INJECTION_ENABLED=true)
fi
products_id=$(docker run -d --name "$products_name" --network host --restart unless-stopped \
  --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m --cpus=0.5 --memory=512m --pids-limit=128 \
  --security-opt no-new-privileges:true --log-opt max-size=10m --log-opt max-file=3 \
  -e JAVA_TOOL_OPTIONS=-Djava.net.preferIPv4Stack=true \
  --mount "type=bind,source=$secret_dir/products-db-password,target=/run/secrets/spring.datasource.password,readonly" \
  --mount "type=bind,source=$secret_dir/microservices-auth-public-key.pem,target=/run/secrets/microservices-auth-public-key.pem,readonly" \
  -e LAB_PRODUCTS_DB_URL='jdbc:postgresql://127.0.0.1:55436/products_db?connectTimeout=3&socketTimeout=5' \
  -e LAB_PRODUCTS_DB_USERNAME=products_service -e LAB_PRODUCTS_JWT_PUBLIC_KEY_FILE=/run/secrets/microservices-auth-public-key.pem \
  -e LAB_PRODUCTS_CORS_ALLOWED_ORIGINS='http://localhost:5173,http://127.0.0.1:5173' \
  "${evaluation_args[@]}" \
  app-personal-distribuidas/microservices-products:local --server.address=127.0.0.1)
created_names+=("$products_name")
created_ids+=("$products_id")
orders_id=$(docker run -d --name "$orders_name" --network host --restart unless-stopped \
  --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m --cpus=0.5 --memory=512m --pids-limit=128 \
  --security-opt no-new-privileges:true --log-opt max-size=10m --log-opt max-file=3 \
  -e JAVA_TOOL_OPTIONS=-Djava.net.preferIPv4Stack=true \
  --mount "type=bind,source=$secret_dir/orders-db-password,target=/run/secrets/spring.datasource.password,readonly" \
  --mount "type=bind,source=$secret_dir/microservices-auth-public-key.pem,target=/run/secrets/microservices-auth-public-key.pem,readonly" \
  -e LAB_ORDERS_DB_URL='jdbc:postgresql://127.0.0.1:55436/orders_db?connectTimeout=3&socketTimeout=5' \
  -e LAB_ORDERS_DB_USERNAME=orders_service -e LAB_ORDERS_JWT_PUBLIC_KEY_FILE=/run/secrets/microservices-auth-public-key.pem \
  -e LAB_ORDERS_PRODUCTS_BASE_URL=http://127.0.0.1:18082 \
  -e LAB_ORDERS_CORS_ALLOWED_ORIGINS='http://localhost:5173,http://127.0.0.1:5173' \
  app-personal-distribuidas/microservices-orders:local --server.address=127.0.0.1)
created_names+=("$orders_name")
created_ids+=("$orders_id")
state_tmp="${container_state}.tmp"
umask 077
printf '%s %s\n%s %s\n%s %s\n' "$auth_name" "$auth_id" "$products_name" "$products_id" "$orders_name" "$orders_id" > "$state_tmp"
mv "$state_tmp" "$container_state"
deployment_succeeded=1
'@
$bash = $bash.Replace('127.0.0.1:55436', "127.0.0.1:$PostgresPort")
$temporaryBash = Join-Path $runTempRoot "deploy-microservices-rootless-$([guid]::NewGuid().ToString('N')).sh"
$readinessPath = Join-Path $runTempRoot "microservices-readiness-$([guid]::NewGuid().ToString('N')).sh"
$cleanupPath = Join-Path $runTempRoot "microservices-cleanup-$([guid]::NewGuid().ToString('N')).sh"
$readinessBash = @'
set -euo pipefail
suffix="$1"
auth_name="microservices-auth${suffix}"
products_name="microservices-products${suffix}"
orders_name="microservices-orders${suffix}"
printf 'parent_netns='
readlink /proc/self/ns/net || true
for name in "$auth_name" "$products_name" "$orders_name"; do
  printf 'container=%s netns=' "$name"
  docker exec "$name" readlink /proc/self/ns/net || true
done
ready=1
for port in 18081 18082 18083; do
  case "$port" in
    18081) name="$auth_name" ;;
    18082) name="$products_name" ;;
    18083) name="$orders_name" ;;
  esac
  port_ready=0
  for attempt in $(seq 1 60); do
    if docker exec "$name" curl --silent --fail "http://127.0.0.1:$port/actuator/health/readiness" >/dev/null; then port_ready=1; break; fi
    sleep 1
  done
  if [ "$port_ready" != "1" ]; then echo "Docker readiness failed for $name on $port" >&2; ready=0; break; fi
done
printf 'parent_listeners:\n'
ss -lntp 2>/dev/null | grep -E ':(18081|18082|18083)([[:space:]]|$)' || true
if [ "$ready" = "1" ]; then exit 0; fi
exit 1
'@
$cleanupBash = @'
set -euo pipefail
container_state="$1"
port_helper="$2"
repo_root="$3"
port_state="$4"
suffix="$5"
remove_forwarding="$6"
if [ -f "$container_state" ]; then
  while read -r name expected_id; do
    [ -n "$name" ] && [ -n "$expected_id" ] || continue
    case "$name" in
      "microservices-auth${suffix}"|"microservices-products${suffix}"|"microservices-orders${suffix}") ;;
      *) echo "refusing unexpected container name in ownership state" >&2; exit 2 ;;
    esac
    [[ "$expected_id" =~ ^[0-9a-f]{64}$ ]] || { echo "refusing invalid container ID in ownership state" >&2; exit 2; }
    current_id=$(docker container inspect --format '{{.Id}}' "$name" 2>/dev/null || true)
    if [ "$current_id" = "$expected_id" ]; then docker container rm --force "$expected_id" >/dev/null; fi
  done < "$container_state"
fi
if [ "$remove_forwarding" = "1" ]; then
  python3 "$port_helper" --action Remove --repo-root "$repo_root" --state-path "$port_state" --container-suffix="$suffix"
fi
rm -f -- "$container_state"
'@
New-Item -ItemType Directory -Path $runTempRoot -Force | Out-Null
[System.IO.File]::WriteAllText(
    $temporaryBash,
    $bash.Replace("`r`n", "`n"),
    [System.Text.Encoding]::ASCII)
[System.IO.File]::WriteAllText($readinessPath, $readinessBash.Replace("`r`n", "`n"), [System.Text.Encoding]::ASCII)
[System.IO.File]::WriteAllText($cleanupPath, $cleanupBash.Replace("`r`n", "`n"), [System.Text.Encoding]::ASCII)
$linuxTemp = (& wsl.exe -d $WslDistribution -- wslpath -a $temporaryBash.Replace('\', '/')).Trim()
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($linuxTemp)) { throw 'Could not map deployment script into WSL.' }
$linuxReadinessPath = (& wsl.exe -d $WslDistribution -- wslpath -a $readinessPath.Replace('\', '/')).Trim()
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($linuxReadinessPath)) { throw 'Could not map readiness script into WSL.' }
$linuxCleanupPath = (& wsl.exe -d $WslDistribution -- wslpath -a $cleanupPath.Replace('\', '/')).Trim()
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($linuxCleanupPath)) { throw 'Could not map cleanup script into WSL.' }
$deploymentLaunched = $false
$deploymentSucceeded = $false
$forwardingCreated = $false
function Test-MicroservicesWindowsHealth {
    foreach ($port in @(18081, 18082, 18083)) {
        try {
            $response = Invoke-WebRequest -Uri "http://127.0.0.1:$port/actuator/health/readiness" -Method Get -NoProxy -TimeoutSec 2 -ErrorAction Stop
            if ([int]$response.StatusCode -ne 200) { return $false }
        }
        catch { return $false }
    }
    return $true
}
try {
    $evaluationArgument = if ($EnableEvaluationFaults) { '1' } else { '0' }
    $deploymentLaunched = $true
    & wsl.exe -d $WslDistribution -- bash $linuxTemp $repositoryPath $evaluationArgument $ContainerSuffix $linuxContainerStatePath
    if ($LASTEXITCODE -ne 0) { throw 'Rootless Microservices deployment failed.' }

    $windowsHealth = Test-MicroservicesWindowsHealth
    & wsl.exe -d $WslDistribution -- bash $linuxReadinessPath $ContainerSuffix
    if ($LASTEXITCODE -ne 0) { throw 'Microservices containers did not pass Docker namespace/readiness checks.' }
    if (-not $windowsHealth) { $windowsHealth = Test-MicroservicesWindowsHealth }

    if (-not $windowsHealth) {
        & wsl.exe -d $WslDistribution -- python3 $linuxHelperPath --action Ensure --repo-root $repositoryPath --state-path $linuxPortStatePath "--container-suffix=$ContainerSuffix"
        if ($LASTEXITCODE -ne 0) { throw 'RootlessKit loopback forwarding failed.' }
        $forwardingCreated = $true
        $windowsHealth = $false
        for ($attempt = 0; $attempt -lt 30; $attempt++) {
            if (Test-MicroservicesWindowsHealth) { $windowsHealth = $true; break }
            Start-Sleep -Seconds 1
        }
        if (-not $windowsHealth) { throw 'Microservices are running in Docker but unreachable from Windows loopback.' }
    }
    $deploymentSucceeded = $true
}
finally {
    if ($deploymentLaunched -and -not $deploymentSucceeded) {
        $removeForwardingArgument = if ($forwardingCreated) { '1' } else { '0' }
        & wsl.exe -d $WslDistribution -- bash $linuxCleanupPath $linuxContainerStatePath $linuxHelperPath $repositoryPath $linuxPortStatePath $ContainerSuffix $removeForwardingArgument
        if ($LASTEXITCODE -ne 0) { Write-Warning "Owned microservices cleanup failed; inspect $containerStatePath" }
    }
    if ($deploymentSucceeded) { Remove-Item -LiteralPath $containerStatePath -Force -ErrorAction SilentlyContinue }
    Remove-Item -LiteralPath $temporaryBash, $readinessPath, $cleanupPath -Force -ErrorAction SilentlyContinue
}
