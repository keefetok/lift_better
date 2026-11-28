# Launch Lift Better Backend (FastAPI :8000) and Frontend (Vite :5173)
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path

Write-Host "Starting FastAPI backend on http://127.0.0.1:8000 ..." -ForegroundColor Cyan
Start-Process powershell -ArgumentList "-NoExit", "-Command", "Set-Location '$Root\backend'; & '$Root\.venv\Scripts\uvicorn.exe' app.main:app --host 127.0.0.1 --port 8000 --reload"

Write-Host "Starting React + Vite frontend on http://localhost:5173 ..." -ForegroundColor Green
Start-Process powershell -ArgumentList "-NoExit", "-Command", "$env:Path = 'C:\Program Files\nodejs;' + $env:Path; Set-Location '$Root\frontend'; & 'C:\Program Files\nodejs\npm.cmd' run dev"
