$ErrorActionPreference = "SilentlyContinue"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$RunDir = Join-Path $ScriptDir ".lan-run"
$RenderedNginx = Join-Path $RunDir "nginx.conf"

$NginxCmd = Get-Command "nginx" -ErrorAction SilentlyContinue
$NginxBin = if ($NginxCmd) { $NginxCmd.Source } else {
  @(
    (Join-Path $ScriptDir "nginx\nginx.exe"),
    "C:\nginx\nginx.exe",
    "C:\tools\nginx\nginx.exe"
  ) | Where-Object { Test-Path $_ } | Select-Object -First 1
}

$NginxPidFile = Join-Path $RunDir "nginx.pid"
if (Test-Path $NginxPidFile) {
  if ($NginxBin -and (Test-Path $RenderedNginx)) {
    & $NginxBin -s quit -c "$($RenderedNginx.Replace('\', '/'))" -p "$($RunDir.Replace('\', '/'))" 2>$null
    Start-Sleep -Milliseconds 300
  }
  if (Test-Path $NginxPidFile) {
    $npid = (Get-Content $NginxPidFile -ErrorAction SilentlyContinue | Select-Object -First 1)
    if ($npid) { Stop-Process -Id ([int]$npid) -Force -ErrorAction SilentlyContinue }
    Remove-Item -Force $NginxPidFile -ErrorAction SilentlyContinue
  }
}

foreach ($name in @("web", "server")) {
  $pidFile = Join-Path $RunDir "${name}.pid"
  if (Test-Path $pidFile) {
    $procId = (Get-Content $pidFile -ErrorAction SilentlyContinue | Select-Object -First 1)
    if ($procId) {
      Stop-Process -Id ([int]$procId) -Force -ErrorAction SilentlyContinue
    }
    Remove-Item -Force $pidFile -ErrorAction SilentlyContinue
  }
}

Write-Host "✅ 已停止 Windows 内网试用服务。" -ForegroundColor Green
