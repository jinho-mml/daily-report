@echo off
cd /d "%~dp0"
node scripts\admin.mjs
if errorlevel 1 pause
