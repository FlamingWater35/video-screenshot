# Downloads the official libmpv Windows development build, stages the runtime
# DLL in src-tauri/resources, and generates the MSVC import library.
#
# Usage:
#   pwsh -File scripts/setup-libmpv.ps1
#   pwsh -File scripts/setup-libmpv.ps1 -Version 20261210 -Force
#
# Everything this script writes is gitignored. In GitHub Actions the step
# passes GH_TOKEN so the release lookup is authenticated (anonymous API calls
# are rate limited on shared runners); without it the script falls back to the
# public release page.

[CmdletBinding()]
param(
  [string]$Version = "20261210",
  [string]$AssetUrl = "",
  [switch]$Force
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

trap {
  $message = $_.Exception.Message
  Write-Host "::error title=Stage libmpv::$message"
  Write-Host $_
  exit 1
}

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

function Resolve-Assets {
  param([string]$Tag)

  $headers = @{
    "User-Agent" = "video-screenshot-build"
    "Accept"     = "application/vnd.github+json"
  }
  if ($env:GH_TOKEN) {
    $headers["Authorization"] = "Bearer $env:GH_TOKEN"
  }

  try {
    $release = Invoke-RestMethod -Headers $headers `
      -Uri "https://api.github.com/repos/shinchiro/mpv-winbuild-cmake/releases/tags/$Tag"
    return @($release.assets)
  } catch {
    Write-Host "GitHub API unavailable ($($_.Exception.Message)); reading the release page instead."
    $page = Invoke-WebRequest -UseBasicParsing `
      -Headers @{ "User-Agent" = "Mozilla/5.0" } `
      -Uri "https://github.com/shinchiro/mpv-winbuild-cmake/releases/expanded_assets/$Tag"
    return @(
      [regex]::Matches($page.Content, '/(mpv-dev-x86_64-[^"/]+\.7z)"') |
        ForEach-Object { $_.Groups[1].Value } |
        Sort-Object -Unique |
        ForEach-Object {
          [pscustomobject]@{
            name                 = $_
            browser_download_url = "https://github.com/shinchiro/mpv-winbuild-cmake/releases/download/$Tag/$_"
          }
        }
    )
  }
}

Write-Host "Resolving libmpv dev build $Version..."
if (-not $AssetUrl) {
  $assets = Resolve-Assets -Tag $Version
  # Prefer the baseline build: the -v3 asset requires AVX2 on end-user CPUs.
  $asset = $assets |
    Where-Object { $_.name -match '^mpv-dev-x86_64-.*\.7z$' -and $_.name -notmatch '-v3-' } |
    Select-Object -First 1
  if (-not $asset) {
    $asset = $assets | Where-Object { $_.name -match '^mpv-dev-x86_64-.*\.7z$' } | Select-Object -First 1
  }
  if (-not $asset) {
    throw "No mpv-dev-x86_64 asset found in release $Version"
  }
  $AssetUrl = $asset.browser_download_url
}

$archive = Join-Path $cache ([IO.Path]::GetFileName($AssetUrl))
if (-not (Test-Path $archive)) {
  Write-Host "Downloading $AssetUrl"
  $downloaded = $false
  for ($attempt = 1; $attempt -le 3; $attempt++) {
    try {
      Invoke-WebRequest -Uri $AssetUrl -OutFile $archive
      $downloaded = $true
      break
    } catch {
      if ($attempt -eq 3) { throw }
      Write-Host "Download attempt $attempt failed ($($_.Exception.Message)); retrying."
      Start-Sleep -Seconds (5 * $attempt)
    }
  }
  if (-not $downloaded) { throw "Could not download $AssetUrl" }
}

$extract = Join-Path $cache "extract"
if (Test-Path $extract) {
  Remove-Item $extract -Recurse -Force
}
New-Item -ItemType Directory -Force $extract | Out-Null

# bsdtar (shipped with Windows) reads 7z archives. Pin the absolute path so a
# GNU tar earlier in PATH cannot claim the command.
$tar = Join-Path $env:SystemRoot "System32\tar.exe"
if (-not (Test-Path $tar)) { $tar = "tar" }
Write-Host "Extracting with $tar"
& $tar -xf $archive -C $extract
if ($LASTEXITCODE -ne 0) {
  $seven = @(
    "C:\Program Files\7-Zip\7z.exe",
    "C:\Program Files (x86)\7-Zip\7z.exe"
  ) | Where-Object { Test-Path $_ } | Select-Object -First 1
  if (-not $seven) {
    throw "Failed to extract $archive with tar and 7-Zip is not installed"
  }
  Write-Host "tar failed; retrying with $seven"
  & $seven x $archive "-o$extract" -y | Write-Host
  if ($LASTEXITCODE -ne 0) {
    throw "Failed to extract $archive with 7-Zip"
  }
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

function Find-Tool {
  param([string]$Name)

  $found = & $vswhere -latest -products * `
    -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 `
    -find "VC\Tools\MSVC\**\bin\Hostx64\x64\$Name" 2>$null |
    Where-Object { $_ -and (Test-Path $_) } |
    Select-Object -First 1
  if ($found) { return $found }

  return Get-ChildItem (Join-Path $vsPath "VC\Tools\MSVC") -Recurse -Filter $Name |
    Where-Object { $_.FullName -match 'Hostx64\\x64' } |
    Select-Object -First 1 -ExpandProperty FullName
}

$dumpbin = Find-Tool "dumpbin.exe"
$libTool = Find-Tool "lib.exe"
if (-not $dumpbin -or -not $libTool) {
  throw "dumpbin.exe/lib.exe were not found in the MSVC toolchain"
}

$exports = & $dumpbin /exports $dllPath 2>&1
$names = $exports |
  Select-String -Pattern '^\s+\d+\s+[0-9A-Fa-f]+\s+[0-9A-Fa-f]+\s+(mpv_\w+)\s*$' |
  ForEach-Object { $_.Matches[0].Groups[1].Value } |
  Sort-Object -Unique

if ($names.Count -lt 10) {
  Write-Host ($exports | Select-Object -Last 20)
  throw "Unexpected export table: only $($names.Count) mpv_* symbols were found"
}

$defPath = Join-Path $resources "mpv.def"
$def = @("LIBRARY libmpv-2.dll", "EXPORTS") + ($names | ForEach-Object { "  $_" })
Set-Content -Path $defPath -Value $def -Encoding ASCII

& $libTool /nologo "/def:$defPath" /machine:x64 "/out:$libPath"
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
