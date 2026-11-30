@echo off
chcp 65001 >nul
title PAR Loan System
cd /d "%~dp0"
echo ========================================================
echo   Starting PAR Loan Management System...
echo ========================================================
echo.
echo Opening browser at http://localhost:3001 in 2 seconds...
start "" http://localhost:3001
node src/server.js
pause
