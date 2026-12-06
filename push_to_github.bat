@echo off
chcp 65001 >nul
title Push to GitHub - PAR System
cd /d "%~dp0"
echo ====================================================
echo  កំពុងរៀបចំ និង Push កូដទៅកាន់ GitHub...
echo  Repository: https://github.com/vuthmuong/PAR-System.git
echo ====================================================
git branch -M main
git remote set-url origin https://github.com/vuthmuong/PAR-System.git
git add -A
git diff --cached --quiet
if %errorlevel% neq 0 (
    git commit -m "Update PAR Loan System (%date% %time%)"
) else (
    echo ℹ️ មិនមានការកែប្រែថ្មីសម្រាប់ Commit ទេ កំពុងពិនិត្យ Push...
)
git push -u origin main
echo ====================================================
if %errorlevel% equ 0 (
    echo  🎉 បាន Push កូដទៅកាន់ GitHub ដោយជោគជ័យ!
) else (
    echo  ⚠️ មានបញ្ហាផ្ទៀងផ្ទាត់សិទ្ធិ (Authentication) សូមពិនិត្យមើលការ Sign In លើ Browser
)
echo ====================================================
pause
