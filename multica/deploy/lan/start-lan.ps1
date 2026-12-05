param(
  [switch]$SkipBuild
)

$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$MulticaDir = (Resolve-Path (Join-Path $ScriptDir "..\..")).Path
$RunDir = Join-Path $ScriptDir ".lan-run"
New-Item -ItemType Directory -Force -Path $RunDir | Out-Null

function Import-DotEnv([string]$Path) {
  if (-not (Test-Path $Path)) { return }
  Get-Content -Path $Path -Encoding UTF8 | ForEach-Object {
    $line = $_.Trim()
    if (-not $line -or $line.StartsWith("#")) { return }
    $idx = $line.IndexOf("=")
    if ($idx -lt 1) { return }
    $key = $line.Substring(0, $idx).Trim()
    $val = $line.Substring($idx + 1).Trim()
    if (($val.StartsWith('"') -and $val.EndsWith('"')) -or ($val.StartsWith("'") -and $val.EndsWith("'"))) {
      $val = $val.Substring(1, $val.Length - 2)
    }
    [Environment]::SetEnvironmentVariable($key, $val, "Process")
  }
}

$EnvFile = Join-Path $MulticaDir ".env"
if (-not (Test-Path $EnvFile)) {
  Write-Error "未找到 $EnvFile，请先参考 .env.example 配置 DATABASE_URL 与密钥。"
  exit 1
}
Import-DotEnv $EnvFile
Import-DotEnv (Join-Path $ScriptDir "lan.env")

$LanPort = if ($env:LAN_PORT) { $env:LAN_PORT } else { "8088" }
$ApiPort = if ($env:API_PORT) { $env:API_PORT } else { "8080" }
$WebPort = if ($env:WEB_PORT) { $env:WEB_PORT } else { "3100" }
$WorkspaceSlug = if ($env:WORKSPACE_SLUG) { $env:WORKSPACE_SLUG } else { "hxim-lab" }

$ParentDir = Split-Path -Parent $MulticaDir
$HximDir = if ($env:HXIM_DIR) { $env:HXIM_DIR } else { Join-Path $ParentDir "HXIM" }
if (-not (Test-Path $HximDir)) {
  Write-Error "未找到 HXIM 目录: $HximDir，请在 deploy\lan\lan.env 中配置 HXIM_DIR。"
  exit 1
}

# 查找 nginx.exe（优先 PATH，其次 deploy\lan\nginx\nginx.exe 或 C:\nginx\nginx.exe）
$NginxBin = $null
$NginxCmd = Get-Command "nginx" -ErrorAction SilentlyContinue
if ($NginxCmd) {
  $NginxBin = $NginxCmd.Source
} else {
  foreach ($candidate in @(
    (Join-Path $ScriptDir "nginx\nginx.exe"),
    "C:\nginx\nginx.exe",
    "C:\tools\nginx\nginx.exe"
  )) {
    if (Test-Path $candidate) { $NginxBin = $candidate; break }
  }
}

if (-not $NginxBin) {
  Write-Host "❌ 未找到 nginx.exe。" -ForegroundColor Red
  Write-Host "   请下载 Windows 版 Nginx (https://nginx.org/en/download.html)，解压到 C:\nginx 或 deploy\lan\nginx\，或安装后加入 PATH："
  Write-Host "   winget install -e --id NginxInc.nginx  （或 scoop install nginx）"
  exit 1
}

# 自动探测 Windows 局域网 IPv4
$LanHost = $env:LAN_HOST
if (-not $LanHost) {
  $ipObj = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object {
      $_.IPAddress -ne "127.0.0.1" -and
      -not $_.IPAddress.StartsWith("169.254.") -and
      $_.InterfaceAlias -notmatch "Loopback|vEthernet.*Default"
    } |
    Sort-Object InterfaceMetric |
    Select-Object -First 1
  $LanHost = if ($ipObj) { $ipObj.IPAddress } else { "127.0.0.1" }
}

$LanOrigin = if ($env:LAN_ORIGIN) { $env:LAN_ORIGIN.TrimEnd("/") } else { "http://${LanHost}:${LanPort}" }

$env:PORT = $ApiPort
$env:FRONTEND_ORIGIN = $LanOrigin
$env:MULTICA_APP_URL = $LanOrigin
$env:LOCAL_UPLOAD_BASE_URL = $LanOrigin
$env:REMOTE_API_URL = "http://127.0.0.1:${ApiPort}"
$env:NEXT_PUBLIC_API_URL = ""
$env:CORS_ALLOWED_ORIGINS = "${LanOrigin},http://localhost:${LanPort},http://127.0.0.1:${LanPort},http://localhost:5173"

$ServerBin = Join-Path $MulticaDir "server\bin\server.exe"
$HximDist = Join-Path $HximDir "dist"

if (-not $SkipBuild) {
  Write-Host "▶ [1/4] 校验数据库迁移..." -ForegroundColor Cyan
  Push-Location (Join-Path $MulticaDir "server")
  try {
    & go run ./cmd/migrate up
    if ($LASTEXITCODE -ne 0) { throw "migrate failed" }

    Write-Host "▶ [2/4] 编译 Go 后端服务 (server\bin\server.exe)..." -ForegroundColor Cyan
    New-Item -ItemType Directory -Force -Path (Join-Path $MulticaDir "server\bin") | Out-Null
    & go build -o bin/server.exe ./cmd/server
    if ($LASTEXITCODE -ne 0) { throw "go build failed" }
  } finally {
    Pop-Location
  }

  Write-Host "▶ [3/4] 构建 Multica Web 后台..." -ForegroundColor Cyan
  $NextLock = Join-Path $MulticaDir "apps\web\.next\lock"
  if (Test-Path $NextLock) { Remove-Item -Force $NextLock }
  Push-Location $MulticaDir
  try {
    & pnpm --filter "@multica/web" build
    if ($LASTEXITCODE -ne 0) { throw "web build failed" }
  } finally {
    Pop-Location
  }

  Write-Host "▶ [4/4] 构建 HXIM 静态客户端 (dist\)..." -ForegroundColor Cyan
  $env:VITE_API_BASE_URL = $LanOrigin
  $env:VITE_WORKBENCH_URL = "${LanOrigin}/${WorkspaceSlug}"
  Push-Location $HximDir
  try {
    & npm run build
    if ($LASTEXITCODE -ne 0) { throw "HXIM build failed" }
  } finally {
    Pop-Location
  }
}

if (-not (Test-Path (Join-Path $HximDist "index.html"))) {
  Write-Error "未找到 $HximDist\index.html，请去掉 -SkipBuild 重新构建。"
  exit 1
}
if (-not (Test-Path $ServerBin)) {
  Write-Error "未找到 $ServerBin，请去掉 -SkipBuild 重新构建。"
  exit 1
}

# 生成 Nginx 配置（Windows nginx 路径必须用正斜杠 /）
$RunDirSlash = $RunDir.Replace("\", "/")
$HximDistSlash = $HximDist.Replace("\", "/")
$RenderedNginx = Join-Path $RunDir "nginx.conf"

$Template = Get-Content -Path (Join-Path $ScriptDir "nginx.conf.template") -Raw -Encoding UTF8
$Rendered = $Template.
  Replace("__RUN_DIR__", $RunDirSlash).
  Replace("__LAN_PORT__", $LanPort).
  Replace("__HXIM_DIST_DIR__", $HximDistSlash).
  Replace("__API_UPSTREAM__", "127.0.0.1:${ApiPort}").
  Replace("__API_PORT__", $ApiPort).
  Replace("__WEB_PORT__", $WebPort)

[System.IO.File]::WriteAllText($RenderedNginx, $Rendered, [System.Text.UTF8Encoding]::new($false))

& $NginxBin -t -c "$($RenderedNginx.Replace('\', '/'))" -p "$RunDirSlash"
if ($LASTEXITCODE -ne 0) {
  Write-Error "Nginx 配置校验失败，请检查 $RenderedNginx"
  exit 1
}

# 停止旧实例
& (Join-Path $ScriptDir "stop-lan.ps1") | Out-Null

Write-Host "▶ 启动 Go 后端 (:${ApiPort})..." -ForegroundColor Cyan
$ServerOut = Join-Path $RunDir "server.log"
$ServerErr = Join-Path $RunDir "server.err.log"
$ServerProc = Start-Process -FilePath $ServerBin -WorkingDirectory $MulticaDir -RedirectStandardOutput $ServerOut -RedirectStandardError $ServerErr -WindowStyle Hidden -PassThru
$ServerProc.Id | Out-File -FilePath (Join-Path $RunDir "server.pid") -Encoding ascii

Write-Host "▶ 启动 Multica Web (:${WebPort})..." -ForegroundColor Cyan
$NextBin = Join-Path $MulticaDir "apps\web\node_modules\next\dist\bin\next"
$WebOut = Join-Path $RunDir "web.log"
$WebErr = Join-Path $RunDir "web.err.log"
$WebProc = Start-Process -FilePath "node" -ArgumentList @("`"$NextBin`"", "start", "-H", "127.0.0.1", "-p", $WebPort) -WorkingDirectory (Join-Path $MulticaDir "apps\web") -RedirectStandardOutput $WebOut -RedirectStandardError $WebErr -WindowStyle Hidden -PassThru
$WebProc.Id | Out-File -FilePath (Join-Path $RunDir "web.pid") -Encoding ascii

Write-Host "▶ 启动 Nginx 统一入口 (:${LanPort})..." -ForegroundColor Cyan
Start-Process -FilePath $NginxBin -ArgumentList @("-c", $RenderedNginx.Replace("\", "/"), "-p", $RunDirSlash) -WorkingDirectory $RunDir -WindowStyle Hidden

Write-Host "▶ 等待服务就绪..." -ForegroundColor Cyan
for ($i = 0; $i -lt 30; $i++) {
  try {
    $r1 = Invoke-WebRequest -Uri "http://127.0.0.1:${LanPort}/im/" -UseBasicParsing -TimeoutSec 2
    $r2 = Invoke-WebRequest -Uri "http://127.0.0.1:${ApiPort}/health" -UseBasicParsing -TimeoutSec 2
    if ($r1.StatusCode -eq 200 -and $r2.StatusCode -eq 200) { break }
  } catch {
    Start-Sleep -Seconds 1
  }
}

Write-Host ""
Write-Host "✅ Windows 内网试用一体服务已启动！" -ForegroundColor Green
Write-Host "------------------------------------------------------------"
Write-Host "  同事访问 HXIM 群聊端 : ${LanOrigin}/im/"
Write-Host "  管理与智能体后台     : ${LanOrigin}/${WorkspaceSlug}/settings?tab=hxim-connectors"
Write-Host "  外部推送 Webhook 基址: ${LanOrigin}/api/webhooks/services/..."
Write-Host "  日志目录             : $RunDir"
Write-Host "  停止服务             : .\deploy\lan\stop-lan.ps1"
Write-Host "  若局域网同事连不上，请管理员放行防火墙端口 ${LanPort}:"
Write-Host "    New-NetFirewallRule -DisplayName 'HXIM-LAN-${LanPort}' -Direction Inbound -Protocol TCP -LocalPort ${LanPort} -Action Allow"
Write-Host "------------------------------------------------------------"
