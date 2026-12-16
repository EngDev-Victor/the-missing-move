@echo off
setlocal EnableExtensions
cd /d "%~dp0"

echo ============================================
echo   THE MISSING MOVE  -  abrir com log
echo ============================================
echo.

set "PY="
where py >nul 2>nul
if not errorlevel 1 set "PY=py -3"
if not defined PY (
  where python >nul 2>nul
  if not errorlevel 1 set "PY=python"
)
if not defined PY (
  echo [ERRO] Python nao encontrado.
  echo Instale em https://www.python.org/downloads/
  echo e marque "Add python.exe to PATH".
  pause
  exit /b 1
)

if not exist ".venv\Scripts\python.exe" (
  echo Criando ambiente Python...
  %PY% -m venv .venv
  if errorlevel 1 goto :fail
)

set "VENV=%~dp0.venv\Scripts\python.exe"

echo Instalando dependencias...
"%VENV%" -m pip install -q --upgrade pip
"%VENV%" -m pip install -q -r requirements.txt
if errorlevel 1 goto :fail

echo Preparando Stockfish e pastas...
"%VENV%" scripts\bootstrap.py
if errorlevel 1 goto :fail

echo.
"%VENV%" scripts\run_with_log.py
set "EXITCODE=%ERRORLEVEL%"
echo.
if not "%EXITCODE%"=="0" (
  echo [AVISO] O app terminou com codigo %EXITCODE%.
  echo Veja o log em data\logs\ultimo.log
)
pause
exit /b %EXITCODE%

:fail
echo.
echo [ERRO] A execucao parou. Leia a mensagem acima.
pause
exit /b 1
