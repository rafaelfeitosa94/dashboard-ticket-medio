"""
Servidor do dashboard de Ticket Médio.

  python -m uvicorn app:app --host 0.0.0.0 --port 8050

Rotas:
  GET  /                -> dashboard (web/index.html)
  GET  /api/dados       -> dados agregados por loja/dia (data/dados.json)
  POST /api/atualizar   -> reexecuta as consultas no SQL Server e regrava o JSON
  GET  /api/status      -> informa se há atualização em andamento
  GET  /api/cupons/faixa?de=&ate=  -> cupons com valor na faixa, por loja/dia
  POST /api/cupons/hist            -> histograma do valor dos cupons no recorte
  GET  /login           -> tela de login; POST /api/login, POST /api/logout, GET /api/me

Acesso: todas as rotas (exceto a tela de login, o CSS e as imagens) exigem a
sessão criada por POST /api/login. Usuário e senha ficam no .env
(DASH_LOGIN / DASH_SENHA); a sessão é um cookie assinado (HMAC, DASH_SECRET).
"""
import base64
import hashlib
import hmac
import io
import json
import os
import threading
import time
import traceback
import urllib.error
import urllib.request
from datetime import datetime

import numpy as np
import pandas as pd
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

import extract

ROOT = os.path.dirname(os.path.abspath(__file__))
WEB_DIR = os.path.join(ROOT, "web")
# Na publicação (Vercel) não há acesso ao SQL Server: os dados chegam prontos pela
# branch `dados` do repositório (ver publicar.py) e o botão "Atualizar dados" fica desativado.
PUBLICADO = bool(os.getenv("VERCEL"))

app = FastAPI(title="Ticket Médio — Grupo Impettus")

# ---------------------------------------------------------------------------
# Autenticação: login/senha do .env, sessão em cookie assinado (HMAC-SHA256).
# ---------------------------------------------------------------------------
AUTH_LOGIN = os.getenv("DASH_LOGIN", "mkt")
AUTH_SENHA = os.getenv("DASH_SENHA", "123")
# Sem DASH_SECRET, deriva o segredo do próprio login/senha: fica estável entre
# reinícios e entre instâncias (no Vercel cada instância é um processo; um segredo
# aleatório por processo faria o cookie valer numa instância e falhar na outra).
# Defina DASH_SECRET (texto longo aleatório) para um segredo independente da senha.
AUTH_SECRET = (os.getenv("DASH_SECRET") or hashlib.sha256(f"tm-dashboard|{AUTH_LOGIN}|{AUTH_SENHA}".encode()).hexdigest()).encode()
COOKIE = "tm_sessao"
SESSAO_S = 12 * 3600            # sessão padrão: 12 h
SESSAO_LEMBRAR_S = 30 * 86400   # "manter conectado": 30 dias
# Rotas abertas (a tela de login precisa do CSS, das fontes/imagens e da própria rota de login)
_ABERTAS = {"/login", "/login.html", "/api/login", "/style.css", "/login.css", "/themes.js", "/favicon.ico"}
_PREFIXOS_ABERTOS = ("/assets/", "/vendor/")
_tentativas: dict[str, list[float]] = {}   # ip -> instantes das falhas recentes
_LIMITE_FALHAS, _JANELA_S = 8, 300


def _assinar(dados: str) -> str:
    mac = hmac.new(AUTH_SECRET, dados.encode(), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(mac).decode().rstrip("=")


def _criar_token(usuario: str, validade_s: int) -> str:
    expira = int(time.time()) + validade_s
    corpo = base64.urlsafe_b64encode(f"{usuario}|{expira}".encode()).decode().rstrip("=")
    return f"{corpo}.{_assinar(corpo)}"


def _usuario_do_token(token: str | None) -> str | None:
    """Devolve o usuário se o cookie for válido e não tiver expirado; senão None."""
    if not token or "." not in token:
        return None
    corpo, ass = token.rsplit(".", 1)
    if not hmac.compare_digest(ass, _assinar(corpo)):
        return None
    try:
        usuario, expira = base64.urlsafe_b64decode(corpo + "=" * (-len(corpo) % 4)).decode().split("|")
        if int(expira) < time.time():
            return None
    except Exception:  # noqa: BLE001
        return None
    return usuario


def _rota_aberta(path: str) -> bool:
    return path in _ABERTAS or path.startswith(_PREFIXOS_ABERTOS)


@app.middleware("http")
async def exigir_login(request: Request, call_next):
    path = request.url.path
    if _rota_aberta(path) or _usuario_do_token(request.cookies.get(COOKIE)):
        resp = await call_next(request)
        # HTML/JS/CSS sempre revalidados (ETag) para o navegador não ficar com versão antiga da página
        if path == "/" or path.endswith((".html", ".js", ".css")):
            resp.headers["Cache-Control"] = "no-cache"
        return resp
    if path.startswith("/api/"):
        return JSONResponse({"detail": "Faça login para continuar."}, status_code=401)
    destino = request.url.path + (("?" + request.url.query) if request.url.query else "")
    return RedirectResponse(f"/login?next={destino}" if destino != "/" else "/login", status_code=302)


class LoginPedido(BaseModel):
    usuario: str = ""
    senha: str = ""
    lembrar: bool = False


def _bloqueado(ip: str) -> bool:
    agora = time.time()
    falhas = [t for t in _tentativas.get(ip, []) if agora - t < _JANELA_S]
    _tentativas[ip] = falhas
    return len(falhas) >= _LIMITE_FALHAS


@app.get("/login")
def tela_login(request: Request):
    if _usuario_do_token(request.cookies.get(COOKIE)):
        return RedirectResponse("/", status_code=302)
    return FileResponse(os.path.join(WEB_DIR, "login.html"), media_type="text/html", headers={"Cache-Control": "no-store"})


@app.post("/api/login")
def login(p: LoginPedido, request: Request, response: Response):
    ip = request.client.host if request.client else "?"
    if _bloqueado(ip):
        raise HTTPException(429, "Muitas tentativas. Aguarde alguns minutos e tente de novo.")
    ok_user = hmac.compare_digest(p.usuario.strip().lower().encode(), AUTH_LOGIN.lower().encode())
    ok_pass = hmac.compare_digest(p.senha.encode(), AUTH_SENHA.encode())
    if not (ok_user and ok_pass):
        _tentativas.setdefault(ip, []).append(time.time())
        time.sleep(0.6)  # desacelera tentativas automáticas
        raise HTTPException(401, "Usuário ou senha inválidos.")
    _tentativas.pop(ip, None)
    validade = SESSAO_LEMBRAR_S if p.lembrar else SESSAO_S
    https = request.url.scheme == "https" or request.headers.get("x-forwarded-proto") == "https"
    response.set_cookie(COOKIE, _criar_token(AUTH_LOGIN, validade), max_age=validade, httponly=True, samesite="lax", path="/", secure=https)
    return {"ok": True, "usuario": AUTH_LOGIN}


@app.post("/api/logout")
def logout(response: Response):
    response.delete_cookie(COOKIE, path="/")
    return {"ok": True}


@app.get("/api/me")
def me(request: Request):
    return {"usuario": _usuario_do_token(request.cookies.get(COOKIE))}


# ---------------------------------------------------------------------------
# Fonte dos dados.
#  - Servidor interno: os arquivos em data/ (gerados por extract.py / botão Atualizar).
#  - Publicação (Vercel): publicar.py roda a extração na máquina interna (agendada) e
#    envia dados.json + cupons_valor.npz para a branch `dados` do repositório no GitHub.
#    Aqui o servidor baixa esses arquivos, guarda em memória e revalida (ETag) a cada
#    DADOS_TTL_S segundos — sem novo deploy. Se o GitHub não responder, usa a cópia
#    que foi embutida na publicação (data/).
# ---------------------------------------------------------------------------
DADOS_REPO = os.getenv("DADOS_REPO", "rafaelfeitosa94/dashboard-ticket-medio")
DADOS_BRANCH = os.getenv("DADOS_BRANCH", "dados")
# Repositório privado: DADOS_TOKEN (token do GitHub só com leitura de conteúdo deste repositório)
# faz a leitura pela API; sem token, lê o raw público.
DADOS_TOKEN = os.getenv("DADOS_TOKEN")
_DADOS_API = bool(DADOS_TOKEN) and not os.getenv("DADOS_URL")
DADOS_URL = os.getenv("DADOS_URL") or (f"https://api.github.com/repos/{DADOS_REPO}/contents/" if _DADOS_API
                                       else f"https://raw.githubusercontent.com/{DADOS_REPO}/{DADOS_BRANCH}/")
DADOS_TTL_S = int(os.getenv("DADOS_TTL_S", "180"))
_remoto: dict[str, dict] = {}   # nome do arquivo -> {"bytes", "etag", "checado", "versao", "erro"}
_remoto_lock = threading.Lock()


def _arquivo_remoto(nome: str) -> dict:
    """Entrada de cache do arquivo `nome` na branch de dados (bytes None se nunca foi obtido)."""
    ent = _remoto.setdefault(nome, {"bytes": None, "etag": None, "checado": 0.0, "versao": 0, "erro": None})
    if time.time() - ent["checado"] < DADOS_TTL_S:
        return ent
    with _remoto_lock:
        if time.time() - ent["checado"] < DADOS_TTL_S:
            return ent
        url = DADOS_URL + nome + (f"?ref={DADOS_BRANCH}" if _DADOS_API else "")
        cab = {"User-Agent": "tm-dashboard", "Cache-Control": "no-cache"}
        if DADOS_TOKEN:
            cab.update({"Authorization": f"Bearer {DADOS_TOKEN}", "Accept": "application/vnd.github.raw+json",
                        "X-GitHub-Api-Version": "2022-11-28"})
        req = urllib.request.Request(url, headers=cab)
        if ent["etag"]:
            req.add_header("If-None-Match", ent["etag"])
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                corpo = r.read()
                if corpo != ent["bytes"]:
                    ent["versao"] += 1
                ent.update(bytes=corpo, etag=r.headers.get("ETag"), erro=None)
        except urllib.error.HTTPError as e:
            ent["erro"] = None if e.code == 304 else f"HTTP {e.code}"
        except Exception as e:  # noqa: BLE001  (sem rede, timeout…): mantém o que já tinha
            ent["erro"] = str(e)[:120]
        ent["checado"] = time.time()
        return ent


def _dados_json():
    """(bytes de dados.json, fonte) — fonte 'github' na publicação, 'local' nos arquivos de data/; (None, None) se não houver."""
    if PUBLICADO:
        ent = _arquivo_remoto("dados.json")
        if ent["bytes"] is not None:
            return ent["bytes"], "github"
    if os.path.exists(extract.OUT_FILE):
        with open(extract.OUT_FILE, "rb") as f:
            return f.read(), "local"
    return None, None


def _atualizado_em(cabecalho: bytes | None):
    """Lê "atualizado_em" do começo do JSON sem carregar o arquivo inteiro."""
    if not cabecalho:
        return None
    head = cabecalho[:300].decode("utf-8", "ignore")
    try:
        return json.loads(head[: head.index('"data_inicio"')].rstrip(", ") + "}")["atualizado_em"]
    except Exception:  # noqa: BLE001
        return None


_ESTADO_VAZIO = {"etapa": None, "mensagem": None, "feito": 0, "total": 0, "log": []}
_estado = {"rodando": False, "inicio": None, "inicio_ts": None, "ultimo_erro": None, "ultimo_ok": None, **_ESTADO_VAZIO}
_lock = threading.Lock()
_LOG_MAX = 60


def _progresso(ev: dict):
    """Callback do coletor: guarda o passo atual e um log curto para o front acompanhar."""
    _estado.update({k: ev[k] for k in ("etapa", "mensagem", "feito", "total") if k in ev})
    if ev.get("mensagem"):
        _estado["log"] = (_estado["log"] + [f"{datetime.now():%H:%M:%S}  {ev['mensagem']}"])[-_LOG_MAX:]


def _atualizar():
    try:
        extract.build(on_progress=_progresso)
        _estado["ultimo_ok"] = datetime.now().strftime("%Y-%m-%d %H:%M")
        _estado["ultimo_erro"] = None
    except Exception:  # noqa: BLE001
        erro = traceback.format_exc().strip().splitlines()[-1]
        _estado["ultimo_erro"] = erro
        _progresso({"etapa": "erro", "mensagem": "ERRO: " + erro})
    finally:
        _estado["rodando"] = False
        _estado["inicio"] = None
        _estado["inicio_ts"] = None


@app.get("/api/dados")
def dados():
    corpo, fonte = _dados_json()
    if corpo is None:
        raise HTTPException(404, "Dados ainda não extraídos. Rode `python extract.py` ou use o botão Atualizar.")
    return Response(corpo, media_type="application/json", headers={"Cache-Control": "no-store", "X-Fonte-Dados": fonte})


@app.get("/api/status")
def status():
    corpo, fonte, erro = None, None, None
    if PUBLICADO:
        ent = _arquivo_remoto("dados.json")
        corpo, fonte, erro = ent["bytes"], "github", ent["erro"]
    if corpo is None and os.path.exists(extract.OUT_FILE):
        with open(extract.OUT_FILE, "rb") as f:
            corpo, fonte = f.read(300), "local"   # só o começo: basta para ler "atualizado_em"
    decorrido = int(time.time() - _estado["inicio_ts"]) if _estado["inicio_ts"] else None
    return {**_estado, "decorrido_s": decorrido, "dados_existem": corpo is not None, "atualizado_em": _atualizado_em(corpo),
            "publicado": PUBLICADO, "fonte": fonte if corpo is not None else None, "fonte_erro": erro}


# ---------------------------------------------------------------------------
# Valor por cupom: data/cupons_valor.parquet (loja, data AAAAMMDD, valor).
# Fica em memória (recarregado quando o arquivo muda) e responde às consultas
# do filtro "Valor do cupom" e do gráfico de cupons por faixa de valor.
# ---------------------------------------------------------------------------
_cupv = {"chave": None, "df": None}
_cupv_lock = threading.Lock()


def _df_de_npz(origem) -> pd.DataFrame:
    z = np.load(origem, allow_pickle=True)
    return pd.DataFrame({"loja": pd.Categorical.from_codes(z["loja_cod"], list(z["loja_cat"])),
                         "data": z["data"], "valor": z["valor"]})


def _ler_cupons_valor_local():
    """Lê o parquet (pandas + pyarrow) ou, sem pyarrow/sem o parquet, a cópia .npz (só numpy)."""
    if os.path.exists(extract.CUPV_FILE):
        try:
            df = pd.read_parquet(extract.CUPV_FILE)
            df["loja"] = df["loja"].astype("category")
            return df
        except ImportError:
            pass
    if os.path.exists(extract.CUPV_NPZ):
        return _df_de_npz(extract.CUPV_NPZ)
    return None


def _cupons_valor():
    """DataFrame (loja, data, valor) em memória; recarregado quando a fonte muda (versão remota ou mtime local)."""
    if PUBLICADO:
        ent = _arquivo_remoto("cupons_valor.npz")
        if ent["bytes"] is not None:
            chave = ("github", ent["versao"])
            with _cupv_lock:
                if _cupv["chave"] != chave:
                    _cupv.update(chave=chave, df=_df_de_npz(io.BytesIO(ent["bytes"])))
                return _cupv["df"]
    arq = extract.CUPV_FILE if os.path.exists(extract.CUPV_FILE) else extract.CUPV_NPZ
    if not os.path.exists(arq):
        return None
    chave = ("local", os.path.getmtime(arq))
    with _cupv_lock:
        if _cupv["chave"] != chave:
            _cupv.update(chave=chave, df=_ler_cupons_valor_local())
        return _cupv["df"]


def _data_int(s):
    """'2026-01-31' -> 20260131 (None se vazio/inválido)."""
    if not s:
        return None
    d = str(s).replace("-", "")[:8]
    return int(d) if d.isdigit() and len(d) == 8 else None


@app.get("/api/cupons/faixa")
def cupons_faixa(de: float | None = None, ate: float | None = None):
    """Cupons com valor dentro de [de, ate], por loja/dia: [[loja, data, cupons, valor], ...]."""
    df = _cupons_valor()
    if df is None:
        raise HTTPException(404, "Valor por cupom ainda não extraído. Clique em Atualizar dados.")
    m = np.ones(len(df), dtype=bool)
    if de is not None:
        m &= df["valor"].values >= de
    if ate is not None:
        m &= df["valor"].values <= ate
    sel = df[m]
    g = sel.groupby(["loja", "data"], observed=True)["valor"].agg(["size", "sum"]).reset_index()
    linhas = [[str(l), f"{d // 10000:04d}-{d // 100 % 100:02d}-{d % 100:02d}", int(n), round(float(v), 2)]
              for l, d, n, v in zip(g["loja"], g["data"], g["size"], g["sum"])]
    return {"de": de, "ate": ate, "cupons": int(len(sel)), "valor": round(float(sel["valor"].sum()), 2), "linhas": linhas}


class HistPedido(BaseModel):
    lojas: list[str] | None = None
    de: str | None = None      # data inicial AAAA-MM-DD
    ate: str | None = None     # data final
    passo: float | None = None  # largura da faixa em R$ (automático se vazio)


_PASSOS = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000]


@app.post("/api/cupons/hist")
def cupons_hist(p: HistPedido):
    """Histograma do valor dos cupons no recorte (lojas + datas): faixas de largura fixa + faixa final aberta."""
    df = _cupons_valor()
    if df is None:
        raise HTTPException(404, "Valor por cupom ainda não extraído. Clique em Atualizar dados.")
    m = np.ones(len(df), dtype=bool)
    if p.lojas is not None:
        # compara códigos da categoria (muito mais rápido que isin em strings)
        cod = df["loja"].cat.categories.get_indexer(p.lojas)
        m &= np.isin(df["loja"].cat.codes.values, cod[cod >= 0])
    d1, d2 = _data_int(p.de), _data_int(p.ate)
    if d1:
        m &= df["data"].values >= d1
    if d2:
        m &= df["data"].values <= d2
    v = df["valor"].values[m]
    v = v[v > 0]
    if len(v) == 0:
        return {"total": 0, "bins": [], "passo": p.passo or 0, "p50": None, "p90": None, "media": None}
    teto = float(np.percentile(v, 98))
    passo = p.passo or next((s for s in _PASSOS if teto / s <= 24), _PASSOS[-1])
    nb = max(1, int(np.ceil(teto / passo)))
    edges = np.arange(0, (nb + 1) * passo, passo, dtype=float)
    idx = np.minimum((v // passo).astype(int), nb)  # última faixa = aberta (>= nb*passo)
    cont = np.bincount(idx, minlength=nb + 1)
    soma = np.bincount(idx, weights=v, minlength=nb + 1)
    bins = [{"de": float(edges[i]), "ate": (float(edges[i + 1]) if i < nb else None), "cupons": int(cont[i]), "valor": round(float(soma[i]), 2)}
            for i in range(nb + 1)]
    return {"total": int(len(v)), "valor": round(float(v.sum()), 2), "passo": passo,
            "p50": round(float(np.median(v)), 2), "p90": round(float(np.percentile(v, 90)), 2), "media": round(float(v.mean()), 2), "bins": bins}


@app.post("/api/atualizar")
def atualizar():
    if PUBLICADO:
        return JSONResponse({"ok": False, "msg": "Na versão publicada não há acesso ao SQL Server: os dados são atualizados automaticamente "
                                                 "pela extração agendada na máquina interna (publicar.py)."}, status_code=400)
    with _lock:
        if _estado["rodando"]:
            return JSONResponse({"ok": False, "msg": "Atualização já em andamento."}, status_code=409)
        _estado.update(_ESTADO_VAZIO, log=[])
        _estado["rodando"] = True
        _estado["inicio"] = datetime.now().strftime("%H:%M:%S")
        _estado["inicio_ts"] = time.time()
        threading.Thread(target=_atualizar, daemon=True).start()
    return {"ok": True, "msg": "Atualização iniciada."}


app.mount("/", StaticFiles(directory=WEB_DIR, html=True), name="web")
