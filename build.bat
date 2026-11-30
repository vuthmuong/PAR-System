@echo off
chcp 65001 >nul
echo ========================================================
echo   Loan PAR Management System - Build & Setup
echo ========================================================
echo.

echo [1/3] Checking Node.js installation...
node -v >nul 2>&1
if %errorlevel% neq 0 (
    echo [ERROR] Node.js is not installed or not in PATH! Please install Node.js.
    pause
    exit /b 1
)
echo [OK] Node.js is installed.

echo.
echo [2/3] Installing dependencies...
call npm install

echo.
echo [3/3] Running build verification...
call npm run build

echo.
echo ========================================================
echo   Build process completed successfully!
echo   To launch the server, run: start.bat or npm start
echo ========================================================
pause
