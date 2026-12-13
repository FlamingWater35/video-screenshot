# Checks the things that stop the native app from starting on Windows.
#
#   powershell -File scripts/doctor.ps1
#
# Exits 0 when the environment looks usable, 1 when a known blocker is found.

[CmdletBinding()]
param()

$ErrorActionPreference = "Continue"
$root = Split-Path -Parent $PSScriptRoot
$problems = @()

function Section([string]$title) {
  Write-Host ""
  Write-Host "== $title" -ForegroundColor Cyan
}

Section "System"
$os = Get-CimInstance Win32_OperatingSystem -ErrorAction SilentlyContinue
Write-Host ("OS:      {0} {1}" -f $os.Caption, [Environment]::OSVersion.Version)
Write-Host ("User:    {0}\{1}" -f $env:USERDOMAIN, $env:USERNAME)
Write-Host ("Session: {0} ({1})" -f (Get-Process -Id $PID).SessionId, $env:SESSIONNAME)

Section "WebView2 runtime"
$client = "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
$runtimeKeys = @(
  "HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\$client",
  "HKLM:\SOFTWARE\Microsoft\EdgeUpdate\Clients\$client",
  "HKCU:\Software\Microsoft\EdgeUpdate\Clients\$client"
)
$version = $null
foreach ($key in $runtimeKeys) {
  $item = Get-ItemProperty $key -ErrorAction SilentlyContinue
  if ($item -and $item.pv) {
    $version = $item.pv
    Write-Host ("Runtime: {0} ({1})" -f $item.pv, $item.location)
  }
}
if (-not $version) {
  $problems += "WebView2 runtime is not registered. Run scripts/repair-webview2.ps1 as administrator."
  Write-Host "Runtime: NOT FOUND" -ForegroundColor Red
}

$runtimeRoot = Join-Path ${env:ProgramFiles(x86)} "Microsoft\EdgeWebView\Application"
if (Test-Path $runtimeRoot) {
  Get-ChildItem $runtimeRoot -Directory |
    Where-Object { $_.Name -match "^\d+\." } |
    ForEach-Object {
      $exe = Join-Path $_.FullName "msedgewebview2.exe"
      Write-Host ("  {0}: msedgewebview2.exe {1}" -f $_.Name, (Test-Path $exe))
      if (-not (Test-Path $exe)) {
        $problems += "WebView2 folder $($_.FullName) is incomplete."
      }
    }
} elseif ($version) {
  $problems += "WebView2 is registered but $runtimeRoot is missing."
}

$edge = Join-Path ${env:ProgramFiles(x86)} "Microsoft\Edge\Application\msedge.exe"
Write-Host ("Edge:    {0}" -f $(if (Test-Path $edge) { $edge } else { "not installed" }))

Section "libmpv"
$dll = Join-Path $root "src-tauri\resources\libmpv-2.dll"
if (Test-Path $dll) {
  Write-Host ("Staged:  {0:N1} MB" -f ((Get-Item $dll).Length / 1MB))
} else {
  $problems += "libmpv-2.dll is not staged. Run npm run libmpv:setup."
  Write-Host "Staged:  missing" -ForegroundColor Red
}

Section "Native app launch"
$launchHint = "npm run tauri:dev"
$exe = Join-Path $env:LOCALAPPDATA "video-screenshot-target\debug\video-screenshot.exe"
if (-not (Test-Path $exe)) {
  $exe = Join-Path $root "src-tauri\target\debug\video-screenshot.exe"
}
if (-not (Test-Path $exe)) {
  Write-Host "No debug binary yet; run npm run tauri:dev or npm run rust:check first."
} else {
  Write-Host "Binary:  $exe"
  $launchHint = if ($exe -like "*video-screenshot-target*") { "npm run dev:windows" } else { "npm run tauri:dev" }
  $log = Join-Path $env:TEMP "video-screenshot-doctor.txt"
  $process = Start-Process -FilePath $exe -PassThru -RedirectStandardError $log -RedirectStandardOutput "$log.out"
  $finished = $process.WaitForExit(10000)
  if (-not $finished) {
    Write-Host "App stayed running (WebView2 created a webview)." -ForegroundColor Green
    $process.Kill()
  } else {
    $process.WaitForExit()
    $err = Get-Content $log -ErrorAction SilentlyContinue | Select-Object -Last 2
    Write-Host "App exited with code $($process.ExitCode):" -ForegroundColor Yellow
    $err | ForEach-Object { Write-Host "  $_" }
    if (($err -join " ") -match "0x8000FFFF|Catastrophic failure") {
      $problems += "WebView2 fails to create a webview (0x8000FFFF). Repair the runtime as administrator."
      $problems += "If installed builds work but dev fails, run 'npm run dev:windows' (builds outside the workspace)."
    }
  }
  Remove-Item $log, "$log.out" -Force -ErrorAction SilentlyContinue
}

Section "Result"
if ($problems.Count -eq 0) {
  Write-Host "No known blockers found. Try: $launchHint" -ForegroundColor Green
  exit 0
}
$problems | ForEach-Object { Write-Host "- $_" -ForegroundColor Yellow }
Write-Host ""
Write-Host "See the Troubleshooting section in README.md." -ForegroundColor Yellow
exit 1
