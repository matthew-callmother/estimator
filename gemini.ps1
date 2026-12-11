$ErrorActionPreference = 'Stop'

$apiKey = [Environment]::GetEnvironmentVariable('GEMINI_API_KEY', 'User')
if ([string]::IsNullOrWhiteSpace($apiKey)) {
  throw 'GEMINI_API_KEY is not set for your Windows user. Add it in Google AI Studio first.'
}

$env:GEMINI_API_KEY = $apiKey
$env:GEMINI_CLI_HOME = Join-Path $PSScriptRoot '.gemini-cli-api'
$cli = Join-Path $PSScriptRoot '.tools\node_modules\.bin\gemini.cmd'

& $cli -m 'gemini-3.5-flash-lite' @args
exit $LASTEXITCODE
