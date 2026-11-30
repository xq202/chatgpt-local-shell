@echo off
setlocal EnableDelayedExpansion

if "%CLS_LAUNCH_CWD%"=="" set "CLS_LAUNCH_CWD=%CD%"
set "SCRIPT_DIR=%~dp0"
if "%SCRIPT_DIR:~-1%"=="\" set "SCRIPT_DIR=%SCRIPT_DIR:~0,-1%"
cd /d "%SCRIPT_DIR%"

REM Load .env if present
if exist "%SCRIPT_DIR%\.env" (
  for /f "usebackq tokens=1,* delims==" %%A in ("%SCRIPT_DIR%\.env") do (
    set "LINE=%%A"
    if not "!LINE!"=="" if not "!LINE:~0,1!"=="#" (
      set "%%A=%%B"
    )
  )
)

REM Ensure bun is in PATH
where bun >nul 2>&1
if errorlevel 1 (
  if exist "%USERPROFILE%\.bun\bin\bun.exe" (
    set "PATH=%USERPROFILE%\.bun\bin;%PATH%"
  ) else (
    echo [SETUP] Chua tim thay 'bun' tren Windows. Dang tu dong cai dat Bun...
    powershell -NoProfile -ExecutionPolicy Bypass -Command "irm bun.sh/install.ps1 | iex"
    if exist "%USERPROFILE%\.bun\bin\bun.exe" (
      set "PATH=%USERPROFILE%\.bun\bin;%PATH%"
    ) else (
      echo [ERROR] Khong the cai dat Bun tu dong. Vui long chay trong PowerShell:
      echo   powershell -c "irm bun.sh/install.ps1 | iex"
      exit /b 1
    )
  )
)

if "%HOST%"=="" set "HOST=127.0.0.1"
if "%PORT%"=="" set "PORT=19888"
set "HEALTH_URL=http://%HOST%:%PORT%/health"
set "STATE_DIR=%SCRIPT_DIR%\.chatgpt-local-shell"
set "PID_FILE=%STATE_DIR%\runner.pid"
set "LOG_FILE=%STATE_DIR%\runner.log"

set "ACTION=%~1"
if "%ACTION%"=="" set "ACTION=fg"

if /I "%ACTION%"=="setup" goto :cmd_setup
if /I "%ACTION%"=="install" goto :cmd_setup
if /I "%ACTION%"=="fg" goto :cmd_fg
if /I "%ACTION%"=="foreground" goto :cmd_fg
if /I "%ACTION%"=="dev" goto :cmd_dev
if /I "%ACTION%"=="bg" goto :cmd_bg
if /I "%ACTION%"=="start" goto :cmd_bg
if /I "%ACTION%"=="daemon" goto :cmd_bg
if /I "%ACTION%"=="stop" goto :cmd_stop
if /I "%ACTION%"=="restart" goto :cmd_restart
if /I "%ACTION%"=="status" goto :cmd_status
if /I "%ACTION%"=="token" goto :cmd_token
if /I "%ACTION%"=="get-token" goto :cmd_token
if /I "%ACTION%"=="logs" goto :cmd_logs
if /I "%ACTION%"=="-h" goto :print_help
if /I "%ACTION%"=="--help" goto :print_help
if /I "%ACTION%"=="help" goto :print_help

echo [Error] Lenh khong hop le: %ACTION%
goto :print_help

:print_help
echo Cach dung: start.bat [lenh]
echo.
echo Lenh ho tro:
echo   setup, install   Cai dat toan bo moi truong (Bun, cls-file CLI, .env, Projects, deps)
echo   fg, foreground   Khoi chay truc tiep tren terminal hien tai (mac dinh)
echo   dev              Khoi chay che do tu reload khi sua code (bun --watch)
echo   bg, start        Khoi chay chay ngam (background) va ghi log
echo   stop             Dung tien trinh server dang chay
echo   restart          Khoi dong lai server o che do chay ngam (bg)
echo   status           Kiem tra trang thai hoat dong cua server
echo   token            Hien thi Auth Token cua phien server hien tai
echo   logs             Xem log khi chay ngam
echo   -h, --help       Hien thi huong dan nay
exit /b 0

:cmd_setup
bun run "%SCRIPT_DIR%\scripts\setup.ts"
exit /b %errorlevel%

:check_health
bun -e "fetch(process.argv[1]).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" "%HEALTH_URL%" >nul 2>&1
exit /b %errorlevel%

:cmd_status
call :check_health
if not errorlevel 1 (
  if exist "%PID_FILE%" (
    set /p RUNNER_PID=<"%PID_FILE%"
    echo [ONLINE] chatgpt-local-shell dang chay ^(PID: !RUNNER_PID!^) tai http://%HOST%:%PORT%
  ) else (
    echo [ONLINE] chatgpt-local-shell dang chay tai http://%HOST%:%PORT%
  )
  exit /b 0
) else (
  echo [OFFLINE] Server khong phan hoi tai http://%HOST%:%PORT%
  exit /b 1
)

:cmd_stop
set "STOPPED=0"
if exist "%PID_FILE%" (
  set /p RUNNER_PID=<"%PID_FILE%"
  if not "!RUNNER_PID!"=="" (
    taskkill /PID !RUNNER_PID! /T /F >nul 2>&1
    set "STOPPED=1"
  )
  del /f /q "%PID_FILE%" >nul 2>&1
)
powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'bun' -and $_.CommandLine -match 'server\.ts' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }" >nul 2>&1
if "%STOPPED%"=="1" (
  echo [STOPPED] Da dung chatgpt-local-shell.
) else (
  echo [INFO] Da gui lenh dung tien trinh server ^(neu co^).
)
exit /b 0

:cmd_bg
call :check_health
if not errorlevel 1 (
  call :cmd_status
  echo Goi y: Dung 'start.bat restart' neu ban vua cap nhat code.
  exit /b 0
)
if not exist "%STATE_DIR%" mkdir "%STATE_DIR%"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$p = Start-Process -FilePath 'bun' -ArgumentList 'run','%SCRIPT_DIR%\server.ts' -WorkingDirectory '%SCRIPT_DIR%' -WindowStyle Hidden -RedirectStandardOutput '%LOG_FILE%' -RedirectStandardError '%LOG_FILE%.err' -PassThru; Set-Content -Path '%PID_FILE%' -Value $p.Id"
for /L %%I in (1,1,30) do (
  call :check_health
  if not errorlevel 1 (
    set /p NEW_PID=<"%PID_FILE%"
    echo [STARTED] chatgpt-local-shell dang chay ngam ^(PID: !NEW_PID!^)
    echo   Dashboard : http://%HOST%:%PORT%
    echo   Log file  : %LOG_FILE%
    exit /b 0
  )
  ping -n 1 -w 150 127.0.0.1 >nul
)
echo [ERROR] Khoi dong that bai. Xem log tai: %LOG_FILE%
exit /b 1

:cmd_restart
call :cmd_stop
ping -n 1 -w 300 127.0.0.1 >nul
goto :cmd_bg

:cmd_fg
call :check_health
if not errorlevel 1 (
  call :cmd_status
  echo Goi y: Dung 'start.bat restart' de khoi dong lai voi code moi.
  exit /b 1
)
bun run "%SCRIPT_DIR%\server.ts"
exit /b %errorlevel%

:cmd_dev
call :check_health
if not errorlevel 1 (
  call :cmd_status
  echo Goi y: Hay dung server hien tai ^('start.bat stop'^) truoc khi chay dev.
  exit /b 1
)
bun --watch "%SCRIPT_DIR%\server.ts"
exit /b %errorlevel%

:cmd_token
bun -e "const fs=require('fs'),path=require('path'),os=require('os');const c=[process.env.SHELL_RUNNER_TOKEN,path.join(os.homedir(),'.chatgpt-local-shell','token'),path.join('%STATE_DIR:\=\\%','token')];for(const x of c){if(!x)continue;if(x===process.env.SHELL_RUNNER_TOKEN&&x.trim()){console.log(x.trim());process.exit(0)}try{if(fs.existsSync(x)){const t=fs.readFileSync(x,'utf8').trim();if(t){console.log(t);process.exit(0)}}}catch{}}console.error('[ERROR] Khong tim thay Auth Token. Hay khoi dong server truoc (start.bat start).');process.exit(1);"
exit /b %errorlevel%

:cmd_logs
if not exist "%STATE_DIR%" mkdir "%STATE_DIR%"
if not exist "%LOG_FILE%" type nul > "%LOG_FILE%"
powershell -NoProfile -Command "Get-Content -Path '%LOG_FILE%' -Tail 50 -Wait"
exit /b %errorlevel%
