# Downloads the official libmpv Windows development build, stages the runtime
# DLL in src-tauri/resources, and generates the MSVC import library.
#
# Usage:
#   pwsh -File scripts/setup-libmpv.ps1
#   pwsh -File scripts/setup-libmpv.ps1 -Version 20261210 -Force
#
# Everything this script writes is gitignored.

[CmdletBinding()]
param(
  [string]$Version = "20261210",
  [string]$AssetUrl = "",
  [switch]$Force
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$root = Split-Path -Parent $PSScriptRoot
$resources = Join-Path $root "src-tauri\resources"
$cache = Join-Path $resources ".cache"
$dllPath = Join-Path $resources "libmpv-2.dll"
$libPath = Join-Path $resources "mpv.lib"

New-Item -ItemType Directory -Force $resources, $cache | Out-Null

if (-not $Force -and (Test-Path $dllPath) -and (Test-Path $libPath)) {
  Write-Host "libmpv is already staged in src-tauri/resources (use -Force to refresh)."
  exit 0
}

Write-Host "Resolving libmpv dev build $Version..."
if (-not $AssetUrl) {
  $release = Invoke-RestMethod `
    -Headers @{ "User-Agent" = "video-screenshot-build" } `
    -Uri "https://api.github.com/repos/shinchiro/mpv-winbuild-cmake/releases/tags/$Version"
  $asset = $release.assets |
    Where-Object { $_.name -match '^mpv-dev-x86_64-.*\.7z$' } |
    Select-Object -First 1
  if (-not $asset) {
    throw "No mpv-dev-x86_64 asset found in release $Version"
  }
  $AssetUrl = $asset.browser_download_url
}

$archive = Join-Path $cache ([IO.Path]::GetFileName($AssetUrl))
if (-not (Test-Path $archive)) {
  Write-Host "Downloading $AssetUrl"
  Invoke-WebRequest -Uri $AssetUrl -OutFile $archive
}

$extract = Join-Path $cache "extract"
if (Test-Path $extract) {
  Remove-Item $extract -Recurse -Force
}
New-Item -ItemType Directory -Force $extract | Out-Null

# bsdtar (shipped with Windows) can read 7z archives.
tar -xf $archive -C $extract
if ($LASTEXITCODE -ne 0) {
  throw "Failed to extract $archive"
}

$dllSource = Get-ChildItem $extract -Recurse -Filter "libmpv-2.dll" | Select-Object -First 1
if (-not $dllSource) {
  throw "libmpv-2.dll was not found in the archive"
}
Copy-Item $dllSource.FullName $dllPath -Force
Write-Host ("Staged {0} ({1:N1} MB)" -f $dllPath, ((Get-Item $dllPath).Length / 1MB))

# --- MSVC import library ---------------------------------------------------

$vswhere = "C:\Program Files (x86)\Microsoft Visual Studio\Installer\vswhere.exe"
if (-not (Test-Path $vswhere)) {
  throw "Visual Studio Build Tools (vswhere) not found; install the MSVC C++ toolchain"
}

$vsPath = & $vswhere -latest -products * `
  -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 `
  -property installationPath
if (-not $vsPath) {
  throw "No Visual Studio installation with the x64 C++ toolchain was found"
}

$hostTools = Get-ChildItem (Join-Path $vsPath "VC\Tools\MSVC") -Recurse -Filter "dumpbin.exe" |
  Where-Object { $_.FullName -match 'Hostx64\\x64' } |
  Select-Object -First 1
$libTool = Get-ChildItem (Join-Path $vsPath "VC\Tools\MSVC") -Recurse -Filter "lib.exe" |
  Where-Object { $_.FullName -match 'Hostx64\\x64' } |
  Select-Object -First 1
if (-not $hostTools -or -not $libTool) {
  throw "dumpbin.exe/lib.exe were not found in the MSVC toolchain"
}

$names = & $hostTools.FullName /exports $dllPath 2>&1 |
  Select-String -Pattern '^\s+\d+\s+[0-9A-Fa-f]+\s+[0-9A-Fa-f]+\s+(mpv_\w+)\s*$' |
  ForEach-Object { $_.Matches[0].Groups[1].Value } |
  Sort-Object -Unique

if ($names.Count -lt 10) {
  throw "Unexpected export table: only $($names.Count) mpv_* symbols were found"
}

$defPath = Join-Path $resources "mpv.def"
$def = @("LIBRARY libmpv-2.dll", "EXPORTS") + ($names | ForEach-Object { "  $_" })
Set-Content -Path $defPath -Value $def -Encoding ASCII

& $libTool.FullName /nologo "/def:$defPath" /machine:x64 "/out:$libPath"
if ($LASTEXITCODE -ne 0) {
  throw "lib.exe failed to create mpv.lib"
}
Write-Host "Generated $libPath with $($names.Count) exports"

# --- Copy the DLL beside existing debug/release binaries -------------------

foreach ($profile in @("debug", "release")) {
  $targetDir = Join-Path $root "src-tauri\target\$profile"
  # Create the directory so a later `cargo build --release` finds the DLL too.
  New-Item -ItemType Directory -Force $targetDir | Out-Null
  Copy-Item $dllPath (Join-Path $targetDir "libmpv-2.dll") -Force
  Write-Host "Copied libmpv-2.dll to src-tauri/target/$profile"
}

Write-Host "libmpv is ready for local development and packaging."
