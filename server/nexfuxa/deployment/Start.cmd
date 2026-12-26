@echo off
setlocal
set "PSModulePath="
powershell.exe -NoProfile -File "%~dp0Maintenance.ps1" -Action Start %*
set "rc=%errorlevel%"
if not "%rc%"=="0" pause
exit /b %rc%
