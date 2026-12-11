@echo off
setlocal
set "GEMINI_CLI_HOME=%~dp0.gemini-cli-api"
for /f "tokens=2,*" %%A in ('reg query "HKCU\Environment" /v GEMINI_API_KEY 2^>nul') do if "%%A"=="REG_SZ" set "GEMINI_API_KEY=%%B"
"%~dp0.tools\node_modules\.bin\gemini.cmd" -m gemini-3.5-flash-lite %*
exit /b %ERRORLEVEL%
