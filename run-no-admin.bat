@echo off
title Gods Eye View - Zero Admin Runner

echo ========================================================
echo   God's Eye View - Taiwan Theater 3D Dashboard
echo   Mode: Zero-Admin Portable (No Admin Rights, No Docker)
echo ========================================================
echo.

cd /d "%~dp0"

set "NODE_VER=v24.22.2"

if not exist "runtime\node.exe" goto GET_NODE
"runtime\node.exe" -v | findstr /b /c:"%NODE_VER%" >nul
if not errorlevel 1 goto CHECK_ENV

echo [1/3] Bundled Node.js is not %NODE_VER%, replacing it...
rd /s /q "runtime"
if exist "runtime\node.exe" goto NODE_LOCKED

:GET_NODE
echo [1/3] Downloading official portable Node.js (approx. 30MB)...
if not exist "runtime" mkdir "runtime"
curl.exe -# -L -o "runtime\node.zip" "https://nodejs.org/dist/%NODE_VER%/node-%NODE_VER%-win-x64.zip"

echo [1/3] Extracting Node.js runtime...
tar.exe -xf "runtime\node.zip" -C "runtime"
xcopy /e /y /q "runtime\node-%NODE_VER%-win-x64\*" "runtime\" >nul 2>&1
rd /s /q "runtime\node-%NODE_VER%-win-x64" >nul 2>&1
del /f /q "runtime\node.zip" >nul 2>&1
if not exist "runtime\node.exe" goto NODE_FAILED
del /f /q "repo\node_modules\.gev-package-lock.json" >nul 2>&1
echo [1/3] Node.js portable runtime successfully configured!
echo.

:CHECK_ENV
set "PATH=%~dp0runtime;%PATH%"

echo [2/3] Runtime environment check:
call node -v
call npm -v
echo.

cd /d "%~dp0repo"

fc /b "package-lock.json" "node_modules\.gev-package-lock.json" >nul 2>&1
if not errorlevel 1 goto LAUNCH_APP

echo [3/3] Installing packages, first run or package list changed. Takes a few mins...
call npm ci
if %errorlevel% neq 0 goto INSTALL_FAILED
copy /y "package-lock.json" "node_modules\.gev-package-lock.json" >nul
echo.

:LAUNCH_APP
echo Opening browser at http://localhost:4173 ...
start http://localhost:4173

echo.
echo ========================================================
echo   God's Eye View is RUNNING!
echo   Press [Ctrl + C] or close this window to stop.
echo ========================================================
call npm run dev

pause
exit /b 0

:NODE_LOCKED
echo [ERROR] Cannot remove the old runtime folder. Run stop-no-admin.bat, then try again.
pause
exit /b 1

:NODE_FAILED
echo [ERROR] Node.js download or extraction failed. Check the network, then try again.
pause
exit /b 1

:INSTALL_FAILED
echo [ERROR] Package installation failed. Check the network, close other Node.js windows, then try again.
pause
exit /b 1
