@echo off
setlocal enabledelayedexpansion
title DEEPERNOVA AI - Rust Master Orchestrator (All Products)
cd /d "%~dp0"
color 0A

cls
echo.
echo  ================================================================
echo     DEEPERNOVA AI ECOSYSTEM  -  RUST MASTER ORCHESTRATOR
echo  ================================================================
echo.
echo   Direktori Aktif : %~dp0
echo   Data Search DB  : D:\deepernova-data\search_engine.db
echo   Search API      : http://127.0.0.1:4000/api/v1/search
echo.
echo   Layanan yang dijalankan otomatis oleh Orchestrator (:3099):
echo     - Rust Core Edge          (:3001)
echo     - Node/Puppeteer Worker   (:3002)
echo     - Rust AI Gateway         (:3005)
echo     - Rust Office Agent       (:3006)
echo     - Rust Search + Crawler   (:4000)
echo     - Rust Order DTE Backend  (:5000)
echo     - Rust Order DTE Edge     (:5173)
echo     - Rust GPU LLM Altern 1.4 (:8000)
echo     - 2 Tunnel Bersih (Backend + Search) + Auto-Sync Vercel
echo.
echo  ================================================================
echo.

:: Bersihkan proses sisa / zombie agar tidak bentrok port atau tunnel
echo [1/3] Membersihkan proses DeeperNova lama yang nyangkut...
taskkill /F /IM deepernova-rust-controller.exe >nul 2>&1
taskkill /F /IM deepernova-rust-core.exe >nul 2>&1
taskkill /F /IM deepernova-rust-gateway.exe >nul 2>&1
taskkill /F /IM deepernova-rust-office.exe >nul 2>&1
taskkill /F /IM deepernova-rust-search.exe >nul 2>&1
taskkill /F /IM deepernova-rust-dte.exe >nul 2>&1
taskkill /F /IM deepernova-rust-dte-edge.exe >nul 2>&1
taskkill /F /IM deepernova-rust-llm.exe >nul 2>&1
taskkill /F /IM cloudflared.exe >nul 2>&1
taskkill /F /IM llama-server.exe >nul 2>&1
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-CimInstance Win32_Process | Where-Object { $_.Name -ieq 'node.exe' -and $_.CommandLine -match 'server[/\\]+server\.js' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }" >nul 2>&1
timeout /t 1 /nobreak >nul

:: Cek binary Rust Master Orchestrator
set "CTRL_EXE=%~dp0rust-server\target\release\deepernova-rust-controller.exe"
if not exist "%CTRL_EXE%" (
    color 0C
    echo [ERROR] Binary Orchestrator tidak ditemukan:
    echo         %CTRL_EXE%
    pause
    exit /b 1
)

:: Validasi binary Search Engine agar AI tidak berjalan tanpa mesin pencari internal
set "SEARCH_EXE=%~dp0rust-server\target\release\deepernova-rust-search.exe"
if not exist "%SEARCH_EXE%" (
    color 0C
    echo [ERROR] Binary DeeperNova Search tidak ditemukan:
    echo         %SEARCH_EXE%
    echo         Build Rust release terlebih dahulu agar fallback search internal tersedia.
    pause
    exit /b 1
)

:: Paksa worker memakai Rust Search lokal sebagai fallback utama
set "DEEPERNOVA_SEARCH_API_URL=http://127.0.0.1:4000/api/v1"
set "SEARCH_DB_PATH=D:\deepernova-data\search_engine.db"

:: Cek Node.js untuk Worker :3002
where node >nul 2>&1
if %errorlevel% neq 0 (
    color 0C
    echo [ERROR] Node.js tidak ditemukan!
    pause
    exit /b 1
)

echo [2/3] Menjalankan DeeperNova Rust Master Orchestrator...
echo [3/3] Biarkan jendela ini terbuka selama server aktif (Ctrl+C untuk berhenti).
echo.
"%CTRL_EXE%"

if %errorlevel% neq 0 (
    color 0C
    echo.
    echo  [ERROR] Orchestrator berhenti dengan error! Cek output di atas.
    echo.
)

pause
