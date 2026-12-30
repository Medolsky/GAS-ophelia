param(
  [Parameter(Mandatory = $true)]
  [string]$RootDir
)

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$runtimeDir = Join-Path $RootDir 'rdp\runtime'
$zipPath    = Join-Path $RootDir 'rdp\node-portable.zip'
$tmpDir     = Join-Path $RootDir 'rdp\_node_tmp'

$fallbackUrl = 'https://nodejs.org/dist/v22.24.0/node-v22.24.0-win-x64.zip'
$downloadUrl = $fallbackUrl

try {
  $shas = (Invoke-WebRequest -Uri 'https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt' -UseBasicParsing -TimeoutSec 15).Content
  $line = ($shas -split "`n" | Where-Object { $_ -match '(node-v22\.\d+\.\d+-win-x64\.zip)$' } | Select-Object -First 1)
  if ($line -and $line -match '(node-v22\.\d+\.\d+-win-x64\.zip)') {
    $downloadUrl = 'https://nodejs.org/dist/latest-v22.x/' + $Matches[1]
  }
} catch {
  # Use pinned fallback URL if index check fails
}

Write-Host "       Download: $downloadUrl" -ForegroundColor Cyan
$ProgressPreference = 'SilentlyContinue'
Invoke-WebRequest -Uri $downloadUrl -OutFile $zipPath -UseBasicParsing

Write-Host "       Mengekstrak ke $runtimeDir ..." -ForegroundColor Cyan
if (Test-Path $tmpDir) { Remove-Item $tmpDir -Recurse -Force }
Expand-Archive -Path $zipPath -DestinationPath $tmpDir -Force

$inner = Get-ChildItem -Path $tmpDir -Directory | Select-Object -First 1
if (-not $inner) {
  throw 'Struktur zip Node.js tidak valid.'
}

if (Test-Path $runtimeDir) { Remove-Item $runtimeDir -Recurse -Force }
Move-Item -Path $inner.FullName -Destination $runtimeDir
Remove-Item $tmpDir -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item $zipPath -Force -ErrorAction SilentlyContinue

Write-Host "       [OK] Node.js Portable siap di $runtimeDir" -ForegroundColor Green
