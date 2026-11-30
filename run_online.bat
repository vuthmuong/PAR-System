@echo off
chcp 65001 >nul
title PAR Loan System
cd /d "%~dp0"
node start_online.js
