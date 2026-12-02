"""
Extração dos dados do dashboard de Ticket Médio.

Lê sql/faturamento.sql e sql/cupons.sql (as consultas originais, com UNION ALL),
divide cada uma nos seus ramos (linhas "UNION ALL"), roda ramo a ramo no SQL Server
com o filtro de data >= 2026-01-01, agrega por LOJA + DATA no pandas e grava um
JSON compacto em data/dados.json.

Rodar ramo a ramo é ~15x mais rápido do que o UNION ALL inteiro (plano ruim no
SQL Server 2014) e dá log de progresso por ramo.

Uso:  python extract.py
"""
import json
import os
import re
import sys
import time
import unicodedata
import warnings
from datetime import datetime

import pandas as pd

# pandas avisa que prefere SQLAlchemy; a conexão pyodbc direta funciona e é mais rápida aqui
warnings.filterwarnings("ignore", message=".*pandas only supports SQLAlchemy.*")
from dotenv import load_dotenv

ROOT = os.path.dirname(os.path.abspath(__file__))
SQL_DIR = os.path.join(ROOT, "sql")
DATA_DIR = os.path.join(ROOT, "data")
OUT_FILE = os.path.join(DATA_DIR, "dados.json")
CUPV_FILE = os.path.join(DATA_DIR, "cupons_valor.parquet")  # uma linha por cupom (loja, data, valor)
CUPV_NPZ = os.path.join(DATA_DIR, "cupons_valor.npz")        # mesma tabela em numpy (lida onde não há pyarrow, ex.: Vercel)
DATA_INICIO = "2026-01-01"

load_dotenv(os.path.join(ROOT, ".env"))

# Nome de exibição de cada marca (chave = nome normalizado, sem acento)
MARCAS = {
    "BENDITO": "Bendito",
    "BUTECO": "Buteco Seu Rufino",
    "ESPETTO": "Espetto Carioca",
    "MANE": "Mané",
    "SIRENE": "Sirène",
}

_UNION_RE = re.compile(r"^\s*union\s+all\s*$", re.IGNORECASE | re.MULTILINE)


def conn_string() -> str:
    return (
        f"DRIVER={{{os.getenv('DB_DRIVER', 'ODBC Driver 17 for SQL Server')}}};"
        f"SERVER={os.getenv('DB_SERVER')};DATABASE={os.getenv('DB_NAME', 'master')};"
        f"UID={os.getenv('DB_USER')};PWD={os.getenv('DB_PASSWORD')};TrustServerCertificate=yes"
    )


def norm(s) -> str:
    """Maiúsculas, sem acento, sem espaços extras — usado como chave de junção/coluna."""
    if s is None or (isinstance(s, float) and pd.isna(s)):
        return ""
    s = unicodedata.normalize("NFKD", str(s))
    s = "".join(c for c in s if not unicodedata.combining(c))
    return " ".join(s.upper().split())


def marca_key(s) -> str:
    k = norm(s)
    for key in MARCAS:
        if key in k:
            return key
    return k or "OUTRAS"


def strip_comments(sql: str) -> str:
    return "\n".join(l for l in sql.splitlines() if not l.strip().startswith("--"))


def branches(name: str) -> list[str]:
    with open(os.path.join(SQL_DIR, f"{name}.sql"), encoding="utf-8") as f:
        sql = strip_comments(f.read())
    return [b.strip() for b in _UNION_RE.split(sql) if b.strip()]


class Progresso:
    """Acompanha a coleta: imprime no console e repassa a quem pediu (o servidor)."""

    def __init__(self, on_progress=None, total=0):
        self.on_progress = on_progress
        self.total = total
        self.feito = 0

    def __call__(self, msg: str, etapa: str = "", avancar: bool = False):
        if avancar:
            self.feito += 1
        print(msg, flush=True)
        if self.on_progress:
            self.on_progress({"etapa": etapa, "mensagem": msg.strip(), "feito": self.feito, "total": self.total})


def _fonte(b: str) -> str:
    """Nome legível do ramo: a primeira tabela/view do FROM, se houver."""
    m = re.search(r"\bfrom\s+((?:\[[^\]]*\]|\w+)(?:\.(?:\[[^\]]*\]|\w+))*)", b, re.IGNORECASE)
    return m.group(1).replace("[", "").replace("]", "") if m else b.strip().splitlines()[0][:50]


def run_branches(name: str, date_col: str, cn, prog: Progresso) -> pd.DataFrame:
    parts = []
    bs = branches(name)
    prog(f"{name}: {len(bs)} ramos", etapa=name)
    for i, b in enumerate(bs, 1):
        wrapped = f"SELECT * FROM (\n{b}\n) q WHERE q.[{date_col}] >= '{DATA_INICIO}'"
        fonte = _fonte(b)
        prog(f"  ramo {i}/{len(bs)}: consultando {fonte}…", etapa=name)
        t = time.time()
        try:
            df = pd.read_sql(wrapped, cn)
        except Exception as e:  # noqa: BLE001
            raise RuntimeError(f"{name} ramo {i} ({fonte}) falhou: {str(e)[:300]}") from e
        df.columns = [norm(c) for c in df.columns]
        prog(f"  ramo {i}/{len(bs)}: {len(df):,} linhas em {time.time() - t:.1f}s ({fonte})", etapa=name, avancar=True)
        parts.append(df)
    return pd.concat(parts, ignore_index=True, sort=False)


def salvar_cupons_valor(cupv: pd.DataFrame, nome_loja: dict, prog: Progresso) -> dict:
    """Grava data/cupons_valor.parquet (uma linha por cupom: loja, data, valor).

    `nome_loja` mapeia a chave normalizada para o nome de exibição usado em dados.json,
    para que o servidor consiga cruzar as duas bases pelo mesmo nome de loja.
    """
    prog("Consolidando valor por cupom…", etapa="consolidacao")
    cupv = cupv.copy()
    cupv["DATA"] = pd.to_datetime(cupv["DATA"], errors="coerce").dt.strftime("%Y-%m-%d")
    cupv["K_LOJA"] = cupv["LOJA"].astype(str).str.strip().map(norm)
    cupv["VALOR"] = pd.to_numeric(cupv["VALOR"], errors="coerce")
    cupv = cupv[(cupv["DATA"] >= DATA_INICIO) & cupv["VALOR"].notna() & cupv["DATA"].notna()]
    cupv["LOJA"] = cupv["K_LOJA"].map(nome_loja).fillna(cupv["LOJA"].astype(str).str.strip())
    out = pd.DataFrame({
        "loja": cupv["LOJA"].astype("category"),
        "data": cupv["DATA"].str.replace("-", "").astype("int32"),  # AAAAMMDD (comparação rápida)
        "valor": cupv["VALOR"].astype("float32"),
    })
    out = out.sort_values(["loja", "data"]).reset_index(drop=True)
    os.makedirs(DATA_DIR, exist_ok=True)
    tmp = CUPV_FILE + ".tmp"
    out.to_parquet(tmp, index=False)
    os.replace(tmp, CUPV_FILE)
    salvar_npz(out)
    com_valor = set(out["loja"].unique())
    sem_valor = sorted(set(nome_loja.values()) - com_valor)
    prog(f"  valor por cupom: {len(out):,} cupons em {len(com_valor)} lojas", etapa="consolidacao", avancar=True)
    return {"cupons": int(len(out)), "lojas": int(len(com_valor)), "lojas_sem_valor": sem_valor}


def salvar_npz(out):
    """Cópia da tabela de cupons em numpy (códigos de loja + categorias), lida pelo app onde não há pyarrow."""
    import numpy as np
    cat = out["loja"].astype("category")
    tmp = CUPV_NPZ + ".tmp.npz"
    np.savez_compressed(tmp, loja_cod=cat.cat.codes.to_numpy().astype("int16"),
                        loja_cat=np.array(list(cat.cat.categories), dtype=object),
                        data=out["data"].to_numpy().astype("int32"), valor=out["valor"].to_numpy().astype("float32"))
    os.replace(tmp, CUPV_NPZ)


def build(on_progress=None) -> dict:
    """Roda a coleta completa. `on_progress(dict)` recebe cada passo (usado pelo servidor)."""
    total = len(branches("faturamento")) + len(branches("cupons")) + len(branches("cupons_valor")) + 2  # +2 = consolidações
    prog = Progresso(on_progress, total)
    prog("Conectando ao SQL Server…", etapa="conexao")
    t0 = time.time()
    import pyodbc  # só aqui: a publicação (Vercel) não tem o driver nem acesso ao banco
    cn = pyodbc.connect(conn_string(), timeout=30)

    fat = run_branches("faturamento", "DATA_HORA", cn, prog)
    cup = run_branches("cupons", "DATA", cn, prog)
    cupv = run_branches("cupons_valor", "DATA", cn, prog)
    cn.close()
    prog("Consolidando por loja e dia…", etapa="consolidacao")

    # --- faturamento / TC -------------------------------------------------
    fat["DATA"] = pd.to_datetime(fat["DATA_HORA"]).dt.strftime("%Y-%m-%d")
    fat["LOJA"] = fat["LOJA"].astype(str).str.strip()
    fat["K_LOJA"] = fat["LOJA"].map(norm)
    fat["K_MARCA"] = fat["MARCA"].map(marca_key)
    fat["MUNICIPIO"] = fat["MUNICIPIO"].fillna("").astype(str).str.strip().str.upper()
    fat["UF"] = fat["UF"].fillna("").astype(str).str.strip().str.upper()
    fat["FATURAMENTO"] = pd.to_numeric(fat["FATURAMENTO"], errors="coerce").fillna(0.0)
    fat["TC"] = pd.to_numeric(fat["TC"], errors="coerce").fillna(0.0)
    fat = fat[fat["DATA"] >= DATA_INICIO]
    fat = fat.groupby(["K_LOJA", "DATA"], as_index=False).agg(
        LOJA=("LOJA", "first"),
        K_MARCA=("K_MARCA", "first"),
        MUNICIPIO=("MUNICIPIO", "first"),
        UF=("UF", "first"),
        FATURAMENTO=("FATURAMENTO", "sum"),
        TC=("TC", "sum"),
    )

    # --- cupons -------------------------------------------------------------
    cup["DATA"] = pd.to_datetime(cup["DATA"]).dt.strftime("%Y-%m-%d")
    cup["LOJA"] = cup["LOJA"].astype(str).str.strip()
    cup["K_LOJA"] = cup["LOJA"].map(norm)
    cup["K_MARCA"] = cup["MARCA"].map(marca_key)
    cup["CUPONS"] = pd.to_numeric(cup["CUPONS"], errors="coerce").fillna(0.0)
    cup = cup[cup["DATA"] >= DATA_INICIO]
    cup = cup.groupby(["K_LOJA", "DATA"], as_index=False).agg(
        LOJA_C=("LOJA", "first"), K_MARCA_C=("K_MARCA", "first"), CUPONS=("CUPONS", "sum")
    )

    # --- junção (outer: mantém dias só com faturamento ou só com cupons) ----
    df = fat.merge(cup, on=["K_LOJA", "DATA"], how="outer")
    df["LOJA"] = df["LOJA"].fillna(df["LOJA_C"])
    df["K_MARCA"] = df["K_MARCA"].fillna(df["K_MARCA_C"])
    for c in ("FATURAMENTO", "TC", "CUPONS"):
        df[c] = df[c].fillna(0.0)
    df = df[(df["FATURAMENTO"] != 0) | (df["TC"] != 0) | (df["CUPONS"] != 0)]

    # município/UF da loja: valor mais frequente nos dias com faturamento
    com_mun = df[df["MUNICIPIO"].fillna("") != ""]
    info = com_mun.groupby("K_LOJA")[["MUNICIPIO", "UF"]].agg(lambda s: s.mode().iloc[0] if not s.mode().empty else "")
    df = df.drop(columns=["MUNICIPIO", "UF"]).merge(info, on="K_LOJA", how="left")
    df["MUNICIPIO"] = df["MUNICIPIO"].fillna("").replace("", "SEM MUNICÍPIO")
    df["UF"] = df["UF"].fillna("").replace("", "--")
    df = df.sort_values(["K_MARCA", "LOJA", "DATA"])

    tot = df.groupby("LOJA")[["FATURAMENTO", "CUPONS"]].sum()
    lojas_sem_cupom = sorted(tot[tot["CUPONS"] == 0].index)
    lojas_sem_fat = sorted(tot[tot["FATURAMENTO"] == 0].index)

    # --- valor por cupom (parquet, consultado pelo servidor sob demanda) ----
    nome_loja = dict(zip(df["K_LOJA"], df["LOJA"]))
    info_cupv = salvar_cupons_valor(cupv, nome_loja, prog)

    out = {
        "atualizado_em": datetime.now().strftime("%Y-%m-%d %H:%M"),
        "data_inicio": DATA_INICIO,
        "marcas": MARCAS,
        "colunas": ["loja", "data", "marca", "municipio", "uf", "faturamento", "tc", "cupons"],
        "linhas": [
            [r.LOJA, r.DATA, r.K_MARCA, r.MUNICIPIO, r.UF, round(float(r.FATURAMENTO), 2), float(r.TC), float(r.CUPONS)]
            for r in df.itertuples(index=False)
        ],
        "avisos": {"lojas_sem_cupons": lojas_sem_cupom, "lojas_sem_faturamento": lojas_sem_fat,
                   "lojas_sem_valor_cupom": info_cupv["lojas_sem_valor"]},
        "cupons_valor": {"cupons": info_cupv["cupons"], "lojas": info_cupv["lojas"]},
    }
    os.makedirs(DATA_DIR, exist_ok=True)
    tmp = OUT_FILE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, OUT_FILE)
    prog(
        f"OK em {time.time() - t0:.0f}s: {len(out['linhas']):,} linhas loja/dia, {df['LOJA'].nunique()} lojas, "
        f"{df['DATA'].min()} -> {df['DATA'].max()}",
        etapa="fim",
        avancar=True,
    )
    if lojas_sem_cupom:
        print(f"  aviso: {len(lojas_sem_cupom)} lojas sem cupons: {', '.join(lojas_sem_cupom[:10])}")
    if lojas_sem_fat:
        print(f"  aviso: {len(lojas_sem_fat)} lojas só com cupons: {', '.join(lojas_sem_fat[:10])}")
    return out


if __name__ == "__main__":
    try:
        build()
    except Exception as e:  # noqa: BLE001
        print("ERRO:", e, file=sys.stderr)
        sys.exit(1)
