"""
Publica os dados atualizados do dashboard de Ticket Médio.

1. Roda a extração (extract.build): grava data/dados.json, cupons_valor.parquet e
   cupons_valor.npz — o dashboard local (porta 8050) já passa a usá-los.
2. Envia dados.json + cupons_valor.npz para a branch `dados` do repositório no GitHub
   como um commit único, sem histórico (force-push). O servidor publicado no Vercel
   lê essa branch e recarrega sozinho: não há novo deploy e o repositório não cresce
   a cada rodada.

Uso:
  python publicar.py                 extrai e envia
  python publicar.py --sem-extrair   só envia os arquivos já existentes em data/
  python publicar.py --sem-enviar    só extrai (não mexe no GitHub)

Agendado no Windows (Agendador de Tarefas) via publicar.bat.
Log em data/logs/publicar.log; exit code 0 = ok, 1 = falha.
"""
import os
import shutil
import subprocess
import sys
import time
from datetime import datetime

ROOT = os.path.dirname(os.path.abspath(__file__))
LOG_DIR = os.path.join(ROOT, "data", "logs")
LOG_FILE = os.path.join(LOG_DIR, "publicar.log")
LOCK_FILE = os.path.join(LOG_DIR, "publicar.lock")
LOG_MAX_BYTES = 2_000_000
BRANCH_DADOS = os.getenv("DADOS_BRANCH", "dados")
ARQUIVOS = ["dados.json", "cupons_valor.npz"]   # o que a publicação precisa (o .parquet fica só local)
GIT = shutil.which("git") or r"C:\Program Files\Git\cmd\git.exe"
GIT_ENV = {**os.environ, "GIT_TERMINAL_PROMPT": "0", "GCM_INTERACTIVE": "never"}  # nunca abrir prompt de senha


def log(msg: str):
    linha = f"{datetime.now():%Y-%m-%d %H:%M:%S}  {msg}"
    print(linha, flush=True)
    os.makedirs(LOG_DIR, exist_ok=True)
    if os.path.exists(LOG_FILE) and os.path.getsize(LOG_FILE) > LOG_MAX_BYTES:
        os.replace(LOG_FILE, LOG_FILE + ".1")
    with open(LOG_FILE, "a", encoding="utf-8") as f:
        f.write(linha + "\n")


def git(*args: str) -> str:
    r = subprocess.run([GIT, *args], cwd=ROOT, capture_output=True, text=True, encoding="utf-8", errors="replace", env=GIT_ENV)
    if r.returncode != 0:
        raise RuntimeError(f"git {' '.join(args[:2])} falhou (código {r.returncode}): {(r.stderr or r.stdout).strip()[:400]}")
    return r.stdout.strip()


def _git_stdin(args: list[str], texto: str) -> str:
    """git com entrada pela stdin, em bytes: no Windows o modo texto trocaria \\n por \\r\\n e o \\r entraria nos nomes."""
    r = subprocess.run([GIT, *args], cwd=ROOT, input=texto.encode("utf-8"), capture_output=True, env=GIT_ENV)
    if r.returncode != 0:
        raise RuntimeError(f"git {args[0]} falhou: {r.stderr.decode('utf-8', 'replace').strip()[:300]}")
    return r.stdout.decode().strip()


def extrair():
    import extract
    t = time.time()
    etapa = {"atual": None}

    def progresso(ev):
        # uma linha por ramo concluído / etapa, não o "consultando…" intermediário
        if ev.get("mensagem") and ("linhas em" in ev["mensagem"] or ev.get("etapa") != etapa["atual"]):
            log("  " + ev["mensagem"])
        etapa["atual"] = ev.get("etapa")

    out = extract.build(on_progress=progresso)
    log(f"extração concluída em {time.time() - t:.0f}s — {len(out['linhas']):,} linhas loja/dia, atualizado_em {out['atualizado_em']}")
    return out


def enviar() -> str:
    """Cria um commit solto só com os arquivos de dados e faz force-push para a branch de dados."""
    faltando = [a for a in ARQUIVOS if not os.path.exists(os.path.join(ROOT, "data", a))]
    if faltando:
        raise RuntimeError("arquivos de dados ausentes: " + ", ".join(faltando))
    entradas = []
    for nome in ARQUIVOS:
        sha = git("hash-object", "-w", os.path.join("data", nome))
        entradas.append(f"100644 blob {sha}\t{nome}")
    # Um vercel.json na branch impede o Vercel de tentar publicá-la (o de `main` também a desliga).
    vj = '{\n  "git": { "deploymentEnabled": { "%s": false } }\n}\n' % BRANCH_DADOS
    entradas.append(f"100644 blob {_git_stdin(['hash-object', '-w', '--stdin'], vj)}\tvercel.json")
    tree = _git_stdin(["mktree"], "\n".join(entradas) + "\n")
    msg = f"Dados do dashboard — {datetime.now():%Y-%m-%d %H:%M}"
    commit = git("commit-tree", tree, "-m", msg)
    git("push", "--force", "--quiet", "origin", f"{commit}:refs/heads/{BRANCH_DADOS}")
    # Mantém o commit atual alcançável localmente (ref sem reflog) e descarta os das rodadas
    # anteriores, para o .git não acumular ~5 MB por rodada.
    git("update-ref", f"refs/dados/{BRANCH_DADOS}", commit)
    try:
        git("prune", "--expire=1.hour.ago")
    except RuntimeError as e:  # noqa: PERF203
        log(f"  aviso: {e}")
    return commit


def main(argv: list[str]) -> int:
    sem_extrair = "--sem-extrair" in argv
    sem_enviar = "--sem-enviar" in argv
    os.makedirs(LOG_DIR, exist_ok=True)
    # Evita duas rodadas ao mesmo tempo (o agendador pode disparar de novo enquanto uma extração longa roda)
    if os.path.exists(LOCK_FILE) and time.time() - os.path.getmtime(LOCK_FILE) < 2 * 3600:
        log("outra rodada ainda em execução (data/logs/publicar.lock); saindo")
        return 0
    with open(LOCK_FILE, "w") as f:
        f.write(str(os.getpid()))
    t0 = time.time()
    try:
        log("---- início" + (" (sem extrair)" if sem_extrair else "") + (" (sem enviar)" if sem_enviar else ""))
        if not sem_extrair:
            extrair()
        if not sem_enviar:
            commit = enviar()
            log(f"enviado para origin/{BRANCH_DADOS}: {commit[:10]}")
        log(f"---- fim ok em {time.time() - t0:.0f}s")
        return 0
    except Exception as e:  # noqa: BLE001
        log(f"ERRO: {e}")
        log(f"---- fim com falha em {time.time() - t0:.0f}s")
        return 1
    finally:
        try:
            os.remove(LOCK_FILE)
        except OSError:
            pass


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
