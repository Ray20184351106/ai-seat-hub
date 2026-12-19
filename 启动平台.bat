@echo off
chcp 65001 >nul
setlocal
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

node -e "const http=require('node:http');const req=http.get(process.env.HEALTH_URL,{timeout:1500},res=>{let b='';res.on('data',c=>b+=c);res.on('end',()=>{try{process.exit(res.statusCode===200&&JSON.parse(b).ok===true?0:1);}catch{process.exit(1);}});});req.on('error',()=>process.exit(1));req.on('timeout',()=>{req.destroy();process.exit(1);});" >nul 2>nul
if %errorlevel% equ 0 (
  echo [提示] AI 席位管家已在 %APP_URL% 运行，正在打开浏览器...
  start "" "%APP_URL%"
  exit /b 0
)

echo [启动] 正在启动 AI 席位管家服务 (%APP_URL%)...
echo [提示] 保持此窗口开启以维持本地服务运行；关闭窗口即可停止服务。

start "" /b node -e "const http=require('node:http');const {spawn}=require('node:child_process');let tries=0;const check=()=>{tries++;const req=http.get(process.env.HEALTH_URL,{timeout:1500},res=>{let b='';res.on('data',c=>b+=c);res.on('end',()=>{try{if(res.statusCode===200&&JSON.parse(b).ok===true){spawn('cmd',['/c','start','',process.env.APP_URL],{detached:true,stdio:'ignore',windowsHide:true}).unref();process.exit(0);}}catch{}retry();});});req.on('error',retry);req.on('timeout',()=>{req.destroy();retry();});};const retry=()=>{if(tries>=60)process.exit(0);setTimeout(check,500);};setTimeout(check,500);"

node dist\server\index.js
if errorlevel 1 (
  echo.
  echo [错误] 服务异常退出，请查看上方日志信息。
  pause
  exit /b 1
)

endlocal
