@echo off
setlocal
cd /d "%~dp0"
docker info --format "{{.OSType}}" | findstr /b linux >nul
if errorlevel 1 (
  echo Start Docker Desktop in Linux container mode first.
  exit /b 1
)
set /p expected=<image.id
if not defined expected exit /b 1
docker image inspect nexfuxa-local:eventlogger --format "{{.Id}}" 2>nul | findstr /b /l "%expected%" >nul
if errorlevel 1 (
  docker image load --input runtime.tar
  if errorlevel 1 exit /b 1
)
docker compose up -d --wait --wait-timeout 90
if errorlevel 1 (
  echo Check docker compose logs runtime and targets.txt. Run Stop.cmd to stop this bundle.
  exit /b 1
)
echo NexFuxa ready at http://127.0.0.1:1882
