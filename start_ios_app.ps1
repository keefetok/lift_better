# Build & Serve Lift Better iOS Standalone App (PWA + FastAPI CV Server on LAN :8000)
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$env:Path = "C:\Program Files\nodejs;" + $env:Path

Write-Host "1. Building production iOS Standalone App bundle..." -ForegroundColor Cyan
& "C:\Program Files\nodejs\npm.cmd" run build --prefix "$Root\frontend"

$LanIp = (Get-NetIPAddress -AddressFamily IPv4 |
  Where-Object { $_.IPAddress -notlike "127.*" -and $_.IPAddress -notlike "169.254.*" } |
  Select-Object -First 1 -ExpandProperty IPAddress)

Write-Host ""
Write-Host "=========================================================" -ForegroundColor Green
Write-Host " Lift Better iOS Server Ready!" -ForegroundColor Green
if ($LanIp) {
  Write-Host " Open in iPhone Safari (same Wi-Fi): http://${LanIp}:8000" -ForegroundColor Yellow
}
Write-Host " Local PC URL:                       http://localhost:8000" -ForegroundColor Gray
Write-Host " Tap Share -> 'Add to Home Screen' in Safari to install!" -ForegroundColor Cyan
Write-Host "=========================================================" -ForegroundColor Green
Write-Host ""

Set-Location "$Root\backend"
& "$Root\.venv\Scripts\uvicorn.exe" app.main:app --host 0.0.0.0 --port 8000
