# Reinstalls the Microsoft Edge WebView2 Runtime.
#
# Run from an elevated PowerShell (Run as administrator). The app cannot start
# without a working WebView2 runtime; the Tauri error looks like:
#   Failed to setup app: ... WebView2 error: WindowsError(0x8000FFFF)

[CmdletBinding()]
param()

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  throw "Run this script from an elevated PowerShell (right-click PowerShell -> Run as administrator)."
}

$ErrorActionPreference = "Stop"
$url = "https://go.microsoft.com/fwlink/p/?LinkId=2124703"
$installer = Join-Path $env:TEMP "MicrosoftEdgeWebview2Setup.exe"

Write-Host "Downloading the WebView2 bootstrapper..."
Invoke-WebRequest -Uri $url -OutFile $installer -UseBasicParsing

Write-Host "Installing..."
$process = Start-Process -FilePath $installer -ArgumentList "/silent", "/install" -Wait -PassThru
if ($process.ExitCode -notin @(0, 3010)) {
  throw ("WebView2 installer exited with {0} (0x{1:X8})." -f $process.ExitCode, $process.ExitCode)
}

$client = "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
$runtime = Get-ItemProperty "HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\$client" -ErrorAction SilentlyContinue
if (-not $runtime -or -not $runtime.pv) {
  throw "The installer finished but WebView2 is still not registered. Install Microsoft Edge instead."
}

Write-Host "WebView2 $($runtime.pv) is installed." -ForegroundColor Green
Write-Host "Restart the app (npm run tauri:dev). If it still fails, install Microsoft Edge and reboot."
Remove-Item $installer -Force -ErrorAction SilentlyContinue
