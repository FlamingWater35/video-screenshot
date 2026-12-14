# Runs `tauri dev` with the Rust build output outside the project directory.
#
# Why: creating the native window fails when the debug executable lives under
# some synced/ACL-restricted project folders; installed builds are unaffected.
# Building into %LOCALAPPDATA% works around it without moving the repository.

[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$dll = Join-Path $root "src-tauri\resources\libmpv-2.dll"

if (-not (Test-Path $dll)) {
  throw "libmpv-2.dll is not staged. Run 'npm run libmpv:setup' once, then retry."
}

$target = Join-Path $env:LOCALAPPDATA "video-screenshot-target"
$debug = Join-Path $target "debug"
New-Item -ItemType Directory -Force $debug | Out-Null
Copy-Item $dll (Join-Path $debug "libmpv-2.dll") -Force

$env:CARGO_TARGET_DIR = $target
Write-Host "Building into $target"

Push-Location $root
try {
  npm run tauri:dev
} finally {
  Pop-Location
}
