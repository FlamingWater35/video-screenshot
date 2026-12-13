# Builds a no-installer, single-directory Windows package.
#
# Usage:
#   powershell -File scripts/package-portable.ps1 -Version 1.0.0
#
# Prerequisite: `npm run build:windows` (or a plain tauri build) has produced
# src-tauri/target/release/video-screenshot.exe.

[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)][string]$Version,
  [string]$ExePath = "",
  [string]$OutputDir = ""
)

$ErrorActionPreference = "Stop"

$root = Split-Path -Parent $PSScriptRoot
if (-not $ExePath) {
  $ExePath = Join-Path $root "src-tauri\target\release\video-screenshot.exe"
}
if (-not $OutputDir) {
  $OutputDir = Join-Path $root "dist\artifacts"
}

$exe = Get-Item $ExePath -ErrorAction SilentlyContinue
if (-not $exe) {
  throw "Release executable not found at $ExePath. Run the Tauri build first."
}

$dll = Join-Path $root "src-tauri\resources\libmpv-2.dll"
if (-not (Test-Path $dll)) {
  throw "libmpv-2.dll is not staged. Run scripts/setup-libmpv.ps1 first."
}

$license = Join-Path $root "LICENSE"
$name = "VideoScreenshot_${Version}_x64_portable"
$stage = Join-Path $OutputDir $name
$zip = Join-Path $OutputDir "$name.zip"

New-Item -ItemType Directory -Force $OutputDir | Out-Null
if (Test-Path $stage) {
  Remove-Item $stage -Recurse -Force
}
New-Item -ItemType Directory -Force $stage | Out-Null

Copy-Item $exe.FullName (Join-Path $stage "VideoScreenshot.exe") -Force
Copy-Item $dll (Join-Path $stage "libmpv-2.dll") -Force
if (Test-Path $license) {
  Copy-Item $license (Join-Path $stage "LICENSE") -Force
}

$readme = @"
Video Screenshot $Version (Windows x64, portable)

1. Keep VideoScreenshot.exe and libmpv-2.dll in the same folder.
2. Run VideoScreenshot.exe. Windows 10/11 needs the Microsoft Edge WebView2
   Runtime (already present on current Windows installs).
3. No installation, registry entries or admin rights required. Delete the
   folder to remove the app. Settings live in %APPDATA% and can be removed
   from Settings in the app.

Capture files are written to the folder configured in Settings -> Output.
"@
Set-Content -Path (Join-Path $stage "README.txt") -Value $readme -Encoding UTF8

if (Test-Path $zip) {
  Remove-Item $zip -Force
}
Compress-Archive -Path (Join-Path $stage "*") -DestinationPath $zip -CompressionLevel Optimal

Write-Host "Portable package: $zip"
Write-Host ("Size: {0:N1} MB" -f ((Get-Item $zip).Length / 1MB))

# Keep the staging folder out of the artifacts directory; only the zip ships.
Remove-Item $stage -Recurse -Force
