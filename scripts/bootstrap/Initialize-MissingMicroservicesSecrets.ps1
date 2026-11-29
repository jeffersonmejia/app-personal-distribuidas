[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$directory = (Resolve-Path -LiteralPath (Join-Path $root '.secrets')).Path
if (-not $directory.StartsWith($root + [IO.Path]::DirectorySeparatorChar)) {
    throw 'The local secret directory must remain inside the workspace.'
}
$privatePath = Join-Path $directory 'microservices-auth-private-key.pem'
$publicPath = Join-Path $directory 'microservices-auth-public-key.pem'
$bootstrapPath = Join-Path $directory 'microservices-auth-bootstrap-key'
$privateExists = Test-Path -LiteralPath $privatePath
$publicExists = Test-Path -LiteralPath $publicPath
if ($privateExists -ne $publicExists) {
    throw 'The existing microservices signing pair is incomplete; preserve it and repair it explicitly.'
}

function Write-NewSecretFile([string]$Path, [string]$Value) {
    # CreateNew refuses to overwrite an existing file, including a concurrent creation.
    $stream = [IO.File]::Open($Path, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
    try {
        $bytes = [Text.UTF8Encoding]::new($false).GetBytes($Value)
        $stream.Write($bytes, 0, $bytes.Length)
    } finally { $stream.Dispose() }
}

if (-not $privateExists) {
    $rsa = [Security.Cryptography.RSA]::Create()
    try {
        $rsa.KeySize = 3072
        Write-NewSecretFile $privatePath $rsa.ExportPkcs8PrivateKeyPem()
        Write-NewSecretFile $publicPath $rsa.ExportSubjectPublicKeyInfoPem()
    } finally { $rsa.Dispose() }
    Write-Output 'Created the missing local microservices RSA signing pair.'
}
if (-not (Test-Path -LiteralPath $bootstrapPath)) {
    $random = [Security.Cryptography.RandomNumberGenerator]::GetBytes(48)
    $value = [Convert]::ToBase64String($random).TrimEnd('=').Replace('+', '-').Replace('/', '_')
    Write-NewSecretFile $bootstrapPath $value
    Write-Output 'Created the missing local microservices bootstrap key.'
}
Write-Output 'Existing files and .env were preserved; secret values were not printed.'
