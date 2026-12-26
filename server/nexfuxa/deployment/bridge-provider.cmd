@echo off
if not "%~1"=="compose" exit /b 2
if "%~2"=="metadata" (
  echo {"version":"1.0.0","description":"NexFuxa EventLogger Bridge"}
  exit /b 0
)
if not "%~5"=="bridge" exit /b 2
if "%~4"=="up" goto run
if "%~4"=="down" goto run
exit /b 2
:run
powershell.exe -NoProfile -NonInteractive -File "%~dp0Bridge.ps1" -Action "%~4"
exit /b %errorlevel%
