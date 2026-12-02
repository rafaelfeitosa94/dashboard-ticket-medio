@echo off
rem Extrai os dados do SQL Server e publica na branch `dados` do GitHub (o dashboard no
rem Vercel recarrega sozinho). Chamado pelo Agendador de Tarefas do Windows; log em data\logs\publicar.log.
cd /d "%~dp0"
set PY=C:\Python314\python.exe
if not exist "%PY%" set PY=python
"%PY%" publicar.py %*
