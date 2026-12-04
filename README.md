# Dashboard — Ticket Médio (TM por TC e por cupom)

Acompanha a evolução do ticket médio das lojas do Grupo Impettus a partir de
01/01/2026, com filtros de **data, loja, marca, município, UF** e **spread
(de – até) de TM por cupom e de TM por TC**, temas claro/escuro e identidade
visual que muda conforme a marca (ou a loja) filtrada, baseada nos manuais de marca.

## Como rodar

1. Credenciais do SQL Server ficam em `.env` (já preenchido; não versionar).
2. Dê dois cliques em `iniciar.bat` — ou, no PowerShell, dentro da pasta:

```powershell
python extract.py                               # extrai os dados (1–2 min)
python -m uvicorn app:app --host 0.0.0.0 --port 8050   # sobe o dashboard
```

3. Abra <http://localhost:8050>. Outras pessoas na rede acessam por
   `http://<ip-da-sua-maquina>:8050`.

### Login

O dashboard abre numa **tela de login**. Usuário e senha ficam no `.env`:

```
DASH_LOGIN=***
DASH_SENHA=***
DASH_SECRET=<chave aleatória que assina o cookie de sessão>
```

Para trocar as credenciais, edite essas linhas e reinicie o servidor. Como funciona:

- o servidor (`app.py`) confere usuário/senha em `POST /api/login` e grava um cookie
  de sessão assinado (HMAC-SHA256 com `DASH_SECRET`, `HttpOnly`); a sessão dura 12 h,
  ou 30 dias com "Manter conectado";
- **todas** as rotas (`/`, `/api/*`) exigem a sessão; sem ela a página redireciona
  para `/login` e a API responde `401`. Só a própria tela de login, o CSS e as
  imagens ficam abertos;
- o botão **Sair** no cabeçalho encerra a sessão; se ela expirar, o dashboard volta
  sozinho para o login e retorna à mesma página depois;
- após 8 senhas erradas seguidas no mesmo IP, novas tentativas são recusadas por
  5 minutos.

Se `DASH_SECRET` não existir, o servidor deriva a chave do próprio login/senha
(estável entre reinícios e instâncias); definir `DASH_SECRET` é o recomendado. O acesso é por HTTP na rede interna; para expor fora dela,
coloque um proxy com HTTPS na frente.

### Botão "Atualizar dados"

O botão no topo do dashboard **não consulta o banco pelo navegador**: ele envia
`POST /api/atualizar` e o **coletor que já roda dentro do servidor** (`extract.py`,
importado por `app.py`) reexecuta as consultas no SQL Server, ramo a ramo, e
regrava `data/dados.json`. Enquanto isso:

- um painel abaixo do cabeçalho mostra a etapa atual (qual tabela/view está sendo
  consultada), o andamento (`n/44 etapas`), o tempo decorrido e um log (**Ver log**);
- o dashboard continua utilizável com os dados antigos; ao terminar, os novos dados
  são carregados automaticamente e o carimbo "Dados atualizados em…" muda;
- se a página for recarregada (ou aberta por outra pessoa) durante a coleta, o
  acompanhamento é retomado; um segundo clique não dispara coleta duplicada;
- falhas aparecem no próprio painel, com a mensagem de erro do SQL Server.

A duração depende do servidor: as views `vw_faturamento_*` e `mane_2025_mais1`
podem levar de alguns segundos a vários minutos cada (12 min no total em horário
de pico). A extração também roda sozinha, de hora em hora, pelo workflow do GitHub
Actions "Publicar dados" num runner instalado nesta máquina (ver *Atualização automática*).

O ECharts é carregado do jsdelivr (com fallback para unpkg). Para uso sem internet,
salve `echarts.min.js` (5.5.1) em `web/vendor/` — o `index.html` já tenta esse
caminho como último recurso.

Dependências: Python 3.x com `pyodbc`, `pandas`, `fastapi`, `uvicorn`,
`python-dotenv` e o *ODBC Driver 17 for SQL Server*.

## Publicação no Vercel

O repositório está ligado a um projeto no Vercel: cada `git push` na branch `main`
publica o **código** de novo. Lá o servidor roda como função Python (`vercel.json`,
preset FastAPI, região `gru1`). Não há acesso ao SQL Server, então o botão
"Atualizar dados" fica desativado: os dados chegam pelo fluxo abaixo.

As variáveis `DASH_LOGIN`, `DASH_SENHA` e `DASH_SECRET` ficam nas *Environment
Variables* do projeto no Vercel (o `.env` não é versionado). Dependências da
publicação em `requirements.txt` (sem pyodbc/pyarrow: o `.npz` é lido só com
numpy); para a máquina interna, `pip install -r requirements-local.txt`.

### Atualização automática dos dados

```
GitHub Actions "Publicar dados" (cron de hora em hora / botão Run workflow)
  └► runner self-hosted nesta máquina (C:\actions-runner, a única com acesso ao SQL Server)
        checkout ─► copia o .env local ─► publicar.py
            1. extract.build()  ─► data/dados.json, cupons_valor.parquet, cupons_valor.npz
            2. commit solto com dados.json + cupons_valor.npz ─► force-push ─► origin/dados
Vercel: app.py lê a branch dados (raw público ou API com DADOS_TOKEN) ─► memória ─► revalida a cada 3 min
Navegador: a cada 5 min confere /api/status; se "atualizado_em" mudou, recarrega sem piscar
```

- **Workflow** `.github/workflows/publicar-dados.yml`: `runs-on: [self-hosted, Windows, tm-dashboard]`,
  cron `5 * * * *` (UTC) e `workflow_dispatch`. Histórico, logs e disparo manual na aba *Actions*;
  o log do `publicar.py` fica anexado a cada execução (artefato `publicar-log`, 14 dias).
  As credenciais do banco **não ficam no GitHub**: o workflow copia o `.env` do caminho da variável
  `TM_ENV_PATH` (padrão: a pasta deste projeto nesta máquina). O push para `dados` usa o `GITHUB_TOKEN`.
- **Runner** em `C:\actions-runner` (não é serviço: o usuário não é administrador). A tarefa do Windows
  "GitHub Actions runner - dashboard" o inicia sem janela no logon, via `tools/runner_iniciar.vbs`.
  Se o runner aparecer *offline* na aba Settings → Actions → Runners: `Start-ScheduledTask "GitHub Actions runner - dashboard"`.
  A tarefa antiga "Dashboard Ticket Medio - publicar dados" (que chamava `publicar.bat` direto) ficou
  desativada como reserva.

- `python publicar.py` roda a extração e envia os dois arquivos para a branch `dados`
  como **um único commit sem histórico** (force-push). O repositório não cresce a cada
  rodada e **nenhum deploy é disparado** (`vercel.json` → `git.deploymentEnabled.dados = false`);
  o servidor publicado só recarrega o que mudou. Dos dados novos no banco até a tela:
  o tempo da extração (~15 min) + até ~8 min (cache do GitHub + revalidação).
- **Repositório privado**: o Vercel só consegue ler a branch `dados` com `DADOS_TOKEN` nas variáveis
  de ambiente (token do GitHub com permissão *Contents: read-only* só neste repositório). Sem o token,
  o servidor lê o raw público — que deixa de existir quando o repositório fica privado.
- Opções: `--sem-extrair` (só envia o que já está em `data/`), `--sem-enviar` (só extrai).
  Log em `data/logs/publicar.log`; um `publicar.lock` evita rodadas simultâneas.
- Se o GitHub não responder, o servidor publicado usa a cópia de `data/` embutida no
  deploy (a do último push em `main`). `DADOS_URL` e `DADOS_TTL_S` (segundos) podem
  ser ajustados nas variáveis de ambiente do Vercel.
- O runner roda com o usuário conectado (tela bloqueada serve). Para rodar também sem ninguém
  logado: Agendador de Tarefas → tarefa "GitHub Actions runner - dashboard" → Propriedades →
  "Executar estando o usuário conectado ou não" (pede a senha do Windows). Comandos úteis:

```powershell
Get-ScheduledTask "GitHub Actions runner - dashboard" | Get-ScheduledTaskInfo   # runner iniciado?
Start-ScheduledTask "GitHub Actions runner - dashboard"                          # (re)iniciar o runner
python publicar.py                                                               # rodar a publicação à mão
```

## Estrutura

| Caminho | O que é |
|---|---|
| `sql/faturamento.sql` | Faturamento e TC: cópia da query `vendas.sql` do coletor do ERP (intacta). |
| `sql/cupons.sql` | Cupons (comandas): cópia da query `cupons.sql` do coletor do ERP (intacta). |
| `sql/tc_pag.sql` | "TC P/ PAG" (clientes pelos pagamentos): cópia da query `tc_pag.sql` do coletor do ERP (intacta). |
| `extract.py` | Coletor: divide cada consulta nos ramos `UNION ALL`, roda ramo a ramo com `data >= 2026-01-01`, junta por loja + dia com as regras do ERP e grava `data/dados.json`. `build(on_progress)` reporta cada etapa. |
| `app.py` | Servidor FastAPI: login por sessão (cookie assinado), serve `web/` e as rotas `/api/dados`, `/api/atualizar` (dispara o coletor em segundo plano), `/api/status` (etapa, progresso, log, erro) e `/api/cupons/*`. |
| `web/index.html`, `style.css`, `app.js` | Dashboard (filtros, KPIs, gráficos ECharts, tabela, exportação CSV). |
| `web/login.html` | Tela de login (usa os tokens do tema Impettus e a logo do manual). |
| `web/themes.js` | Tokens de cor e tipografia por marca, extraídos dos manuais. |
| `data/dados.json` | Dados agregados por loja/dia (gerado). |
| `data/cupons_valor.parquet` | Uma linha por cupom (loja, data, valor), para o filtro de valor do cupom (gerado). |
| `data/cupons_valor.npz` | A mesma tabela em numpy, lida na publicação (Vercel), onde não há pyarrow (gerado). |
| `publicar.py`, `publicar.bat` | Extrai e envia `dados.json` + `cupons_valor.npz` para a branch `dados` (lida pelo Vercel). |
| `.github/workflows/publicar-dados.yml` | Workflow do GitHub Actions que roda `publicar.py` de hora em hora no runner self-hosted. |
| `tools/runner_iniciar.vbs` | Inicia o runner (`C:\actions-runner`) sem janela; chamado pela tarefa do Windows no logon. |
| `vercel.json`, `requirements.txt` | Configuração da publicação no Vercel; `requirements-local.txt` adiciona o que a máquina interna precisa. |
| `sql/cupons_valor.sql` | Valor de cada cupom (comanda), com as fontes da consulta de cupons e a conta do dashboard da Ação Copo 15 Anos. |

## Fonte dos dados: a mesma do ERP e do dashboard dos copos

Desde 04/12/2026 este dashboard usa **as mesmas queries e as mesmas regras** do Panorama do ERP
(`erpimpettus/apps/coletor-pdv/sql/`) e do dashboard da Ação Copo 15 Anos, para os três mostrarem
os mesmos números:

| Indicador | Regra (igual ao ERP) | Query |
|---|---|---|
| Faturamento | soma de `FATURAMENTO` dos tipos de venda, por loja e dia | `sql/faturamento.sql` (= `vendas.sql` do coletor) |
| TC das vendas | soma de `TC` (total de clientes) dos tipos de venda, por loja e dia | `sql/faturamento.sql` |
| TC P/ PAG | clientes contados pelos pagamentos (cada pagamento = 1 cliente), tipos de venda somados por loja e dia | `sql/tc_pag.sql` (= `tc_pag.sql` do coletor) |
| **TC (clientes)** | em **cada loja e cada dia**, o **maior** entre o TC das vendas e a TC P/ PAG; loja/dia sem TC P/ PAG fica com o TC das vendas. Corrige o TC lançado errado à mão sem nunca ficar abaixo dele | derivado |
| Cupons | comandas da query de cupons do ERP: Espetto e Mané = controles distintos da `bd_vendas_v3` por loja, dia e tipo de venda; Villa Lobos = comandas da `vw_faturamento_villa_lobos_cupom`; demais marcas como no ERP | `sql/cupons.sql` (= `cupons.sql` do coletor) |
| Dia sem venda | loja/dia sem faturamento e sem TC na query de vendas (só pagamentos ou cupons) **não conta** clientes nem cupons | `extract.py` |
| Valor do cupom | Espetto/Mané: **consumo** da comanda (`valLiquido − valAcrescimo`, sem taxa de serviço), a base da regra "comanda acima de R$ 250" do dashboard dos copos; Villa Lobos: valor da comanda na view; Península: `TOT_CUPON` por comanda (ou soma dos produtos nos dias sem `BD_VENDAS`) | `sql/cupons_valor.sql` |

As queries copiadas do coletor ficam **intactas** (só o cabeçalho de comentários é deste projeto); o
filtro `>= 2026-01-01` entra por fora, ramo a ramo. Quando o B.I. mudar uma query no ERP, copiar o
arquivo de novo para `sql/` e rodar `python publicar.py`. Em `data/dados.json`, cada linha traz também
`tc_vendas` e `tc_pag` (as duas fontes do TC) e `regras.dias_tc_pag_maior` diz em quantos dias loja/dia
a TC P/ PAG corrigiu o TC para cima.

## Cálculo

- **TM por TC** = soma do faturamento ÷ soma de TC (clientes, a regra acima), considerando só os
  dias/lojas com TC informado.
- **TM por cupom** = soma do faturamento ÷ soma de cupons, considerando só os
  dias/lojas com cupons informados.
- **Período anterior** (usado nos Δ) = janela imediatamente anterior, de mesma
  duração, com os mesmos filtros.
- **Spread**: por padrão filtra as **lojas** cujo TM médio no período cai na faixa;
  no modo "Dia" filtra os dias loja a loja.
- **Valor do cupom (de – até)**: conta os **cupons individuais** cujo valor cai na
  faixa (ex.: 250 a 500) e mostra quantos são, que fatia dos cupons representam, o
  valor somado e o TM desses cupons — no tile "Cupons na faixa", nas colunas da
  tabela de lojas e no gráfico "Cupons por faixa de valor". Esse filtro **não
  restringe** os demais indicadores (TM, faturamento etc.); ele responde "quantos
  cupons tenho entre X e Y" dentro do recorte de data/loja/marca/município/UF.
  O valor por cupom vem de `data/cupons_valor.parquet` (uma linha por cupom,
  consulta `sql/cupons_valor.sql`, mesmas fontes e filtros da contagem de cupons)
  e é consultado pelo servidor em `/api/cupons/faixa` e `/api/cupons/hist`.
  Valor usado por fonte: consumo da comanda `valLiquido − valAcrescimo` somado por
  controle (`bd_vendas_v3`, Espetto e Mané — a conta do dashboard dos copos, por isso
  a soma dos cupons não fecha com o faturamento, que inclui taxa de serviço e desconta
  cortesias), `valLiquido` por controle (BD_tc_V2, Bendito e Buteco), `Recebido`
  (DESCONTOS/Buteco), `VlrTotal` (Sirène), soma de `valorTotal` por movimento
  (PRODUTOS SW), `VALOR` por comanda da `vw_faturamento_villa_lobos_cupom` (Villa
  Lobos) e `TOT_CUPON` por comanda (Península; nos dias sem `BD_VENDAS`, a soma dos
  produtos da comanda). Cada cupom conta uma vez, com a mesma chave da contagem de
  cupons; no Sirène o `NrCupom` se repete no dia entre turnos, mas cada linha é uma
  venda distinta.

Por que ramo a ramo: o `UNION ALL` inteiro de faturamento leva ~11 min no
SQL Server 2014 (plano ruim); cada ramo isolado leva segundos.

## Identidade visual por marca

| Marca | Fontes do manual → equivalente web | Cores usadas |
|---|---|---|
| Grupo Impettus (padrão) | Century Gothic / Gotham → Jost / Montserrat | #db702d, #0071bc, #f6cd46 |
| Bendito | Appetite / Mali / Outfit → Fredoka / Outfit | chocolate #63140c, morango #ab1659, hortelã #37b49d, limão #c9d862, maracujá #ffde08 |
| Buteco Seu Rufino | Stroma / Arial Rounded → Bree Serif / Nunito | mogno #56271e, cerveja #e9b412, azul Rufino #183a68, boêmia #9c2433, azulejo #91acda |
| Espetto Carioca | Gobold / Basic Sans → Anton / Work Sans | #ffef93, #ffe52f, #ffb400, #f78400, #df6100, #773413 |
| Mané | Blowbrush / KG Life is Messy / Montserrat → Permanent Marker / Montserrat | vermelho #da0e15, chope #fddf45, grená #0a4021, cimento #3d3d3b, preto night #1e1e1c |
| Sirène | Surfing Capital / Clarendon / Poppins → Arvo / Poppins | sol dourado #edb400, Bis! #151f6d, carmesim #b51918, laranja #f18a00, coral #ea5554, azul Itapoã #3186a9 |

Nos gráficos, os matizes das marcas têm a luminosidade ajustada para passar em
checagens de contraste e daltonismo (claro e escuro); a interface usa as cores
originais.

**Mané:** o manual usa Blowbrush (pincel) nos títulos; a pedido, o dashboard usa
**Oswald** (condensada, mais formal, na linha da Anton do Espetto). O corpo segue
o manual (Montserrat).

### Logos e artes (`web/assets/`)

As logos e os grafismos vêm dos próprios PDFs dos manuais, recortados por
`tools/extrair_artes.py` (renderiza a região da página, remove o fundo chapado e
apara as bordas). Para regenerar depois de trocar um manual:

```powershell
python tools/extrair_artes.py "C:\Users\rfeitosa\Desktop\manuais de marca"
```

| Marca | Logo (claro / escuro) | Arte do cabeçalho |
|---|---|---|
| Grupo Impettus | p.20: preta / branca com raio | p.28: pattern de raios |
| Bendito | p.13 chocolate sobre claro / p.12 limão sobre chocolate | p.9: espiral |
| Buteco Seu Rufino | p.11 azul + vermelho / p.13 amarelo (versão monocromática) | p.17: pattern de garrafas |
| Espetto Carioca | p.13 preta / p.15 branca com TT amarelo | p.20: grafismos coloridos do Rio |
| Mané | p.14 vermelha (serve aos dois temas) | p.19: pattern "MANÉ" |
| Sirène | p.38 dourada (serve aos dois temas) | p.39: símbolo da sereia |

Cada tema em `web/themes.js` aponta `logo` (claro/escuro + altura) e `arte`
(imagem + opacidade por tema). Se uma imagem faltar, o cabeçalho volta ao badge
com as iniciais.
