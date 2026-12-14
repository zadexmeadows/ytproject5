@echo off
cd /d "%~dp0"
powershell.exe -NoProfile -Command "if (-not (Get-NetTCPConnection -LocalPort 55433 -State Listen -ErrorAction SilentlyContinue)) { Start-Process -FilePath node.exe -ArgumentList local-server.cjs -WorkingDirectory (Get-Location).Path -WindowStyle Hidden -RedirectStandardOutput .local/launcher.log -RedirectStandardError .local/launcher.err -PassThru | Select-Object Id }"

