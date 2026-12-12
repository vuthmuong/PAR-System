@echo off
chcp 65001 >nul
title Allow Mobile Access (Port 3001) - PAR Loan System

:: Auto-elevate to Administrator if needed
net session >nul 2>&1
if %errorlevel% neq 0 (
    echo Requesting Administrator permission to open Windows Firewall port 3001...
    powershell -Command "Start-Process '%~f0' -Verb RunAs"
    exit /b
)

echo ============================================================
echo   Opening Windows Firewall TCP Port 3001 for PAR Loan System
echo ============================================================
netsh advfirewall firewall delete rule name="PAR Loan System Mobile (Port 3001)" >nul 2>&1
netsh advfirewall firewall add rule name="PAR Loan System Mobile (Port 3001)" dir=in action=allow protocol=TCP localport=3001 profile=private,domain,public

if %errorlevel% equ 0 (
    echo.
    echo [OK] Firewall Port 3001 is now OPEN for mobile Wi-Fi access!
) else (
    echo.
    echo [ERROR] Failed to add Firewall rule.
)
echo.
pause
