@echo off
setlocal
cd /d "%~dp0"
if not exist .env (
  echo ERROR: Add a local .env first. Sensitive Vercel values cannot be pulled to disk.
  pause
  exit /b 1
)
node st_dni_pull.js --days 30
set CODE=%ERRORLEVEL%
echo.
echo Exit code: %CODE%
echo Results are in the output folder.
pause
exit /b %CODE%
