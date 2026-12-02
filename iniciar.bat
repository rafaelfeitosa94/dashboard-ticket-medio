@echo off
rem Inicia o servidor do dashboard de Ticket Médio e abre o navegador.
cd /d "%~dp0"
if not exist "data\dados.json" (
  echo Dados ainda nao extraidos. Rodando a extracao (1 a 2 minutos)...
  python extract.py
)
start "" http://localhost:8050
python -m uvicorn app:app --host 0.0.0.0 --port 8050
