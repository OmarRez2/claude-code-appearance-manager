@echo off
where node.exe >nul 2>&1 || (echo Install Node.js 22 or newer from nodejs.org & pause & exit /b 1)
node "%~dp0setup.js" %*
if "%~1"=="" pause
