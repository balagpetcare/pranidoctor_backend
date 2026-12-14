<#
 Runs the portal smoke test end to end in ONE PowerShell session:
   1. makes a throw-away PORTAL_JWT_SECRET in memory (never printed, never written to disk or git),
   2. starts the backend on a spare port with that secret (only this process is started and later stopped),
   3. runs scripts/portal-smoke.ts against it,
   4. stops the backend it started.
 Usage:  cd E:\PraniDoctor\pranidoctor-backend ; .\scripts\run-portal-smoke.ps1
#>
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path -Parent $PSScriptRoot)

$port = 3010
if (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) {
  Write-Host "Port $port is already in use - free it or edit `$port in this script." -ForegroundColor Red
  exit 2
}

$bytes = New-Object byte[] 48
[System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
$env:PORTAL_JWT_SECRET = [Convert]::ToBase64String($bytes).Replace('+','-').Replace('/','_').TrimEnd('=')
$env:PORT = "$port"
$env:BASE_URL = "http://localhost:$port"

$log = Join-Path $env:TEMP 'portal-smoke-backend.log'
$err = Join-Path $env:TEMP 'portal-smoke-backend.err.log'
$srv = Start-Process -FilePath 'cmd.exe' -ArgumentList '/c','npx tsx src/server.ts' -PassThru -WindowStyle Hidden -RedirectStandardOutput $log -RedirectStandardError $err
$code = 2
try {
  Write-Host "Starting backend (pid $($srv.Id)) on port $port ..."
  $up = $false
  for ($i = 0; $i -lt 90; $i++) {
    Start-Sleep -Seconds 1
    if ($srv.HasExited) { break }
    try { $r = Invoke-WebRequest -Uri "$($env:BASE_URL)/api/portal/auth/me" -UseBasicParsing -ErrorAction Stop } catch { if ($_.Exception.Response -and [int]$_.Exception.Response.StatusCode -eq 401) { $up = $true; break } }
  }
  if (-not $up) {
    Write-Host 'Backend did not come up. Last log lines:' -ForegroundColor Red
    Get-Content $log, $err -Tail 25 -ErrorAction SilentlyContinue
  } else {
    npx tsx scripts/portal-smoke.ts @args
    $code = $LASTEXITCODE
  }
} finally {
  if ($srv -and -not $srv.HasExited) { & taskkill.exe /PID $srv.Id /T /F | Out-Null }
  Remove-Item Env:\PORTAL_JWT_SECRET -ErrorAction SilentlyContinue
}
exit $code
