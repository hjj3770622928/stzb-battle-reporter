@echo off
chcp 65001 >nul
cd /d "%~dp0"
title 率土战报助手 - 启动
rem 探测 node（需 >=22.5.0 以支持内置 node:sqlite）
set "NODE=node"
where node >nul 2>&1
if errorlevel 1 (
  echo [错误] 未找到 node，请先安装 Node.js v22.5+ 并加入 PATH
  ping -n 3 127.0.0.1 >nul
  exit /b 1
)
netstat -ano | findstr ":3535" | findstr "LISTENING" >nul 2>&1
if not errorlevel 1 goto open
echo [1/2] 正在启动服务器...
start "stzb-server" /min cmd /c "cd /d ""%~dp0"" && ""%NODE%"" src/server.js > server.log 2>&1"
ping -n 3 127.0.0.1 >nul
:open
echo [2/2] 正在打开浏览器...
start "" http://localhost:3535
ping -n 2 127.0.0.1 >nul
exit
