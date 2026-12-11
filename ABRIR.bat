@echo off
setlocal EnableExtensions
cd /d "%~dp0"

echo ============================================
echo   THE MISSING MOVE  -  treinador de bullet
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
  echo.
  echo Instale em https://www.python.org/downloads/
  echo e marque a caixa "Add python.exe to PATH" durante a instalacao.
  echo.
  pause
  exit /b 1
)

if not exist ".venv\Scripts\python.exe" (
  echo Criando ambiente Python...
  %PY% -m venv .venv
  if errorlevel 1 goto :fail
)

set "VENV=%~dp0.venv\Scripts\python.exe"

echo Instalando dependencias (so na primeira vez)...
"%VENV%" -m pip install -q --upgrade pip
"%VENV%" -m pip install -q -r requirements.txt
if errorlevel 1 goto :fail

echo Preparando Stockfish e arquivos...
"%VENV%" scripts\bootstrap.py
if errorlevel 1 goto :fail

echo.
echo Abrindo o The Missing Move...
echo (Para encerrar, feche esta janela ou pressione Ctrl+C)
echo.
set "TMM_OPEN_BROWSER=1"
"%VENV%" -m app.server.main
if errorlevel 1 goto :fail
exit /b 0

:fail
echo.
echo [ERRO] A execucao parou. Leia a mensagem acima.
echo.
pause
exit /b 1
