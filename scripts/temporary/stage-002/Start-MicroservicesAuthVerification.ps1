[CmdletBinding()]
param(
    [string]$WslDistribution = 'Ubuntu',
    [int]$PostgresPort = 55436,
    [int]$ServerPort = 18084
)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..\..')).Path
$secretDir = Join-Path $root '.secrets'
$required = @('auth-db-password', 'microservices-auth-bootstrap-key', 'microservices-auth-private-key.pem', 'microservices-auth-public-key.pem')
foreach ($name in $required) {
    if (-not (Test-Path -LiteralPath (Join-Path $secretDir $name) -PathType Leaf)) { throw "Missing local secret '$name'." }
}
$containerName = 'microservices-auth-verification'
$existing = (& wsl.exe -d $WslDistribution -- docker container inspect $containerName 2>$null)
if ($LASTEXITCODE -eq 0) { throw "Refusing to replace existing container '$containerName'." }

$pgContainer = "app-personal-distribuidas-stage002-consolidation-microservices-postgres-1"
$databaseExists = (& docker exec $pgContainer psql -U laboratory_bootstrap -d postgres -tA -c "SELECT 1 FROM pg_database WHERE datname='auth_stage002_verify';").Trim()
if ($LASTEXITCODE -ne 0) { throw 'Could not inspect the local microservices PostgreSQL database catalog.' }
if ($databaseExists -eq '1') {
    $tableCount = (& docker exec $pgContainer psql -U laboratory_bootstrap -d auth_stage002_verify -tA -c "SELECT count(*) FROM pg_tables WHERE schemaname='auth';").Trim()
    if ($LASTEXITCODE -ne 0 -or $tableCount -ne '0') { throw 'The existing verification database is not empty; refusing to alter it.' }
}
else {
    & docker exec $pgContainer psql -U laboratory_bootstrap -d postgres -v ON_ERROR_STOP=1 -c 'CREATE DATABASE auth_stage002_verify OWNER auth_service;'
    if ($LASTEXITCODE -ne 0) { throw 'Could not create isolated auth_stage002_verify database.' }
}

$secretPath = (& wsl.exe -d $WslDistribution -- wslpath -a (($secretDir).Replace('\', '/'))).Trim()
$tempScript = Join-Path $env:TEMP ("stage002-auth-verify-$([guid]::NewGuid().ToString('N')).sh")
$bash = @'
set -euo pipefail
secret_dir="$1"
docker run -d --name microservices-auth-verification --network host --restart unless-stopped \
  --read-only --tmpfs /tmp:rw,noexec,nosuid,size=64m --cpus=0.5 --memory=512m --pids-limit=128 \
  --security-opt no-new-privileges:true --log-opt max-size=10m --log-opt max-file=3 \
  --mount "type=bind,source=$secret_dir/auth-db-password,target=/run/secrets/spring.datasource.password,readonly" \
  --mount "type=bind,source=$secret_dir/microservices-auth-bootstrap-key,target=/run/secrets/microservices-auth-bootstrap-key,readonly" \
  --mount "type=bind,source=$secret_dir/microservices-auth-private-key.pem,target=/run/secrets/microservices-auth-private-key.pem,readonly" \
  --mount "type=bind,source=$secret_dir/microservices-auth-public-key.pem,target=/run/secrets/microservices-auth-public-key.pem,readonly" \
  -e LAB_AUTH_DB_URL="jdbc:postgresql://127.0.0.1:$2/auth_stage002_verify?connectTimeout=3&socketTimeout=5" \
  -e LAB_AUTH_DB_USERNAME=auth_service -e LAB_AUTH_DB_PASSWORD_FILE=/run/secrets/spring.datasource.password \
  -e LAB_AUTH_BOOTSTRAP_SECRET_FILE=/run/secrets/microservices-auth-bootstrap-key \
  -e LAB_AUTH_JWT_PRIVATE_KEY_FILE=/run/secrets/microservices-auth-private-key.pem \
  -e LAB_AUTH_JWT_PUBLIC_KEY_FILE=/run/secrets/microservices-auth-public-key.pem \
  -e LAB_AUTH_JWT_PUBLIC_KEY_LOCATION=file:/run/secrets/microservices-auth-public-key.pem \
  -e LAB_AUTH_QUARKUS_SERVER_ADDRESS=127.0.0.1 -e LAB_AUTH_QUARKUS_SERVER_PORT="$3" \
  app-personal-distribuidas/microservices-auth:local
for attempt in $(seq 1 60); do
  if docker exec microservices-auth-verification curl --silent --fail "http://127.0.0.1:$3/actuator/health/readiness" >/dev/null; then
    docker ps --filter name=microservices-auth-verification --format '{{.Names}} {{.Status}}'
    exit 0
  fi
  sleep 1
done
docker logs --tail 60 microservices-auth-verification
exit 1
'@
Set-Content -LiteralPath $tempScript -Value $bash -Encoding ascii
try {
    $linuxScript = (& wsl.exe -d $WslDistribution -- wslpath -a $tempScript.Replace('\', '/')).Trim()
    & wsl.exe -d $WslDistribution -- bash $linuxScript $secretPath $PostgresPort $ServerPort
    if ($LASTEXITCODE -ne 0) { throw 'Isolated microservices Auth verification deployment failed.' }
}
finally { Remove-Item -LiteralPath $tempScript -Force -ErrorAction SilentlyContinue }
