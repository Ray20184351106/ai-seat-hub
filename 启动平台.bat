@echo off
chcp 65001 >nul
setlocal EnableDelayedExpansion
title AI 席位管家 — 本地管理平台

cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [错误] 未检测到 Node.js，请先安装 Node.js 24+ 后重试。
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [1/4] 首次运行：正在安装后端依赖...
  call npm install
  if errorlevel 1 (
    echo [错误] 后端依赖安装失败。
    pause
    exit /b 1
  )
)

if not exist "web\node_modules" (
  echo [2/4] 首次运行：正在安装前端依赖...
  call npm --prefix web install
  if errorlevel 1 (
    echo [错误] 前端依赖安装失败。
    pause
    exit /b 1
  )
)

if not exist "web\dist\index.html" (
  echo [3/4] 未检测到前端构建产物，正在构建 web\dist...
  call npm run build:web
  if errorlevel 1 (
    echo [错误] 前端构建失败。
    pause
    exit /b 1
  )
)

if not exist "dist\server\index.js" (
  echo [4/4] 未检测到后端构建产物，正在编译服务端...
  call npm run build:server
  if errorlevel 1 (
    echo [错误] 服务端编译失败。
    pause
    exit /b 1
  )
)

set "PORT=3845"
set "APP_URL=http://127.0.0.1:%PORT%"
set "HEALTH_URL=%APP_URL%/api/health"

powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -Uri '%HEALTH_URL%' -TimeoutSec 2; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>nul
if %errorlevel% equ 0 (
  echo [提示] AI 席位管家已在 %APP_URL% 运行，正在打开浏览器...
  start "" "%APP_URL%"
  exit /b 0
)

echo [启动] 正在启动 AI 席位管家服务 (%APP_URL%)...
echo [提示] 保持此窗口开启以维持本地服务运行；关闭窗口即可停止服务。

start "" /b powershell -NoProfile -WindowStyle Hidden -Command "for ($i = 0; $i -lt 60; $i++) { Start-Sleep -Milliseconds 500; try { $r = Invoke-WebRequest -UseBasicParsing -Uri '%HEALTH_URL%' -TimeoutSec 2; if ($r.StatusCode -eq 200) { Start-Process '%APP_URL%'; break } } catch {} }"

node dist\server\index.js
if errorlevel 1 (
  echo.
  echo [错误] 服务异常退出，请查看上方日志信息。
  pause
  exit /b 1
)

endlocal
