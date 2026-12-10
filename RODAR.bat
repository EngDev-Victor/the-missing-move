@echo off
setlocal EnableExtensions
cd /d "%~dp0"

echo ============================================
echo   THE MISSING MOVE  -  analise de partidas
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

echo Verificando o codigo...
"%VENV%" -m compileall -q app scripts
if errorlevel 1 goto :fail

echo Testando o pipeline...
"%VENV%" -m app.cli selftest
if errorlevel 1 goto :fail

set "PGN=%~1"
if not "%PGN%"=="" goto :havepgn
if exist "data\pgn\rakerls.pgn" (
  set "PGN=data\pgn\rakerls.pgn"
  goto :havepgn
)
for %%F in (data\pgn\*.pgn) do if not defined PGN set "PGN=%%F"
:havepgn
if not exist "%PGN%" (
  echo [ERRO] Nenhum PGN encontrado.
  echo.
  echo Baixe suas partidas no Chess.com e salve como:
  echo   data\pgn\rakerls.pgn
  echo.
  echo Dica: voce tambem pode ARRASTAR o arquivo .pgn
  echo para cima deste RODAR.bat.
  echo.
  pause
  exit /b 1
)

echo.
echo Analisando: "%PGN%"
echo Isso pode levar alguns minutos. Pode deixar rodando.
echo.
"%VENV%" -m app.cli analyze --pgn "%PGN%" --out relatorio.html --limit 200
if errorlevel 1 goto :fail

echo.
echo Pronto! Abrindo o relatorio...
start "" "relatorio.html"
pause
exit /b 0

:fail
echo.
echo [ERRO] A execucao parou. Leia a mensagem acima.
echo.
pause
exit /b 1
