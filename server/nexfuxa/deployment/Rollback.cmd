@echo off
setlocal
set "PSModulePath="
powershell.exe -NoProfile -File "%~dp0Maintenance.ps1" -Action Rollback %*
set "rc=%errorlevel%"
if "%~1"=="" pause
exit /b %rc%
