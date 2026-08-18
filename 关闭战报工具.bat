@echo off
chcp 65001 >nul
title 率土战报助手 - 关闭
echo 正在查找并关闭率土战报助手服务器...
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":3535" ^| findstr "LISTENING"') do (
  taskkill /f /pid %%a >nul 2>&1
)
echo 处理完成。如需确认可运行 netstat -ano | findstr 3535
ping -n 2 127.0.0.1 >nul
exit
