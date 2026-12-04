@echo off
setlocal
cd /d "%~dp0"

where corepack >nul 2>nul
if errorlevel 1 (
  echo [ERROR] corepack not found. Install Node.js 18+ first.
  pause
  exit /b 1
)

if not exist ".env" (
  echo [ERROR] Missing .env. Copy .env.example to .env and fill DATABASE_URL and SESSION_SECRET.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo Installing dependencies...
  call corepack pnpm install --frozen-lockfile
  if errorlevel 1 goto :error
)

call corepack pnpm dev
if errorlevel 1 goto :error
exit /b 0

:error
echo.
echo Startup failed. See the error above.
pause
exit /b 1
