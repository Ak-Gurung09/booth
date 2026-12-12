@echo off
title Kiju PhotoBooth Server
cd /d "%~dp0"

echo ==========================================
echo        KIJU PHOTOBOOTH LAUNCHER
echo ==========================================
echo.

where node >nul 2>nul
if errorlevel 1 (
    echo ERROR: Node.js is not installed. Install it from https://nodejs.org and run this again.
    pause
    exit /b 1
)

if not exist "node_modules" (
    echo [1/3] Installing dependencies...
    call npm install
    if errorlevel 1 (
        echo ERROR: npm install failed. Check Node.js installation.
        pause
        exit /b 1
    )
)

echo [2/3] Checking Android USB tool (ADB)...
set "ADB_BIN="
if exist "%~dp0adb\adb.exe" set "ADB_BIN=%~dp0adb\adb.exe"
if not defined ADB_BIN if exist "%~dp0platform-tools\adb.exe" set "ADB_BIN=%~dp0platform-tools\adb.exe"
if not defined ADB_BIN if defined ANDROID_HOME if exist "%ANDROID_HOME%\platform-tools\adb.exe" set "ADB_BIN=%ANDROID_HOME%\platform-tools\adb.exe"
if not defined ADB_BIN if exist "%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe" set "ADB_BIN=%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe"
if not defined ADB_BIN if exist "%LOCALAPPDATA%\Microsoft\WinGet\Links\adb.exe" set "ADB_BIN=%LOCALAPPDATA%\Microsoft\WinGet\Links\adb.exe"
if not defined ADB_BIN for /d %%D in ("%LOCALAPPDATA%\Microsoft\WinGet\Packages\Google.PlatformTools*") do if exist "%%D\platform-tools\adb.exe" set "ADB_BIN=%%D\platform-tools\adb.exe"
if not defined ADB_BIN for /f "delims=" %%A in ('where adb 2^>nul') do if not defined ADB_BIN set "ADB_BIN=%%A"

if defined ADB_BIN (
    echo Found ADB: "%ADB_BIN%"
    set "ADB_PATH=%ADB_BIN%"
    "%ADB_BIN%" start-server >nul 2>nul
    echo The booth keeps the phone USB link alive by itself: plug the phone in any time.
) else (
    echo ADB ^(Android Platform-Tools^) is not on this laptop yet.
    echo The booth downloads it automatically from Google on first start - about 8 MB, no admin needed.
    echo It goes into "%~dp0platform-tools" and is reused next time.
)

echo.
echo [3/3] Starting Kiju PhotoBooth server...
echo Keep this window OPEN while using the booth.
echo.

start "" /b cmd /c "timeout /t 2 /nobreak >nul && start http://localhost:3000/booth"
node server.js
pause
