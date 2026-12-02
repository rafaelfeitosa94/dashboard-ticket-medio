-- Valor de cada cupom (uma linha por cupom) a partir de 2026-01-01.
-- Derivada das mesmas fontes e filtros da consulta de cupons (sql/cupons.sql),
-- trocando o COUNT por o valor do documento. Usada pelo filtro "Valor do cupom"
-- e pelo gráfico de cupons por faixa de valor.
-- extract.py roda cada ramo separadamente e grava data/cupons_valor.parquet.
--
-- Colunas: LOJA, DATA, VALOR, MARCA
-- Valor usado por fonte:
--   BD_tc_V2 (Espetto/Mané/Bendito/Buteco 2025+) ...... valLiquido
--   PRODUTOS SW (Espetto, sistema antigo) .............. soma de valorTotal por movimentoId
--   DESCONTOS (Buteco, sistema antigo) ................. Recebido
--   bd_vendas (Sirène) ................................. VlrTotal (uma linha por venda; o NrCupom se repete
--                                                        no dia entre turnos/caixas, mas são vendas distintas)
--   bd_zig BD_TC (Villa Lobos) ......................... soma de productsValue_float por transactionId
--   bd_peninsula_frest BD_VENDAS (Península) ........... TOT_PAGO

SELECT l.lojas AS 'LOJA', CAST(p.dataVenda AS DATE) AS 'DATA', p.valLiquido AS 'VALOR', 'ESPETTO' AS 'MARCA'
FROM bd_espetto_2025.dbo.BD_tc_V2 p
JOIN bd_espetto_2025.dbo.BD_LOJAS_DEGUST l ON l.id = p.codLoja
WHERE p.cancelada = 'N' AND p.dataVenda >= '2026-01-01'

union all

SELECT l.lojas AS 'LOJA', CAST(p.dataVenda AS DATE) AS 'DATA', p.valLiquido AS 'VALOR', 'MANÉ' AS 'MARCA'
FROM bd_mane_2025.dbo.BD_tc_V2 p
JOIN bd_mane_2025.dbo.BD_LOJAS_DEGUST l ON l.id = p.codLoja
WHERE p.cancelada = 'N' AND p.dataVenda >= '2026-01-01'

union all

SELECT l.lojas AS 'LOJA', CAST(p.dataVenda AS DATE) AS 'DATA', p.valLiquido AS 'VALOR', 'BENDITO' AS 'MARCA'
FROM bd_bendito_2025.dbo.BD_tc_V2 p
JOIN bd_bendito_2025.dbo.BD_LOJAS_DEGUST l ON l.id = p.codLoja
WHERE p.cancelada = 'N' AND p.dataVenda >= '2026-01-01'

union all

SELECT l.lojas AS 'LOJA', CAST(p.dataVenda AS DATE) AS 'DATA', p.valLiquido AS 'VALOR', 'BUTECO' AS 'MARCA'
FROM bd_buteco_2025.dbo.BD_tc_V2 p
JOIN bd_buteco_2025.dbo.BD_LOJAS_DEGUST l ON l.id = p.codLoja
WHERE p.cancelada = 'N' AND p.dataVenda >= '2026-01-01'

union all

SELECT L.LOJAS AS 'LOJA', CONVERT(DATE, P.data) AS 'DATA', SUM(TRY_CONVERT(float, REPLACE(P.valorTotal, ',', '.'))) AS 'VALOR', 'ESPETTO' AS 'MARCA'
FROM bd_espetto.dbo.[PRODUTOS SW] P
JOIN bd_espetto.dbo.BD_LOJAS L ON L.[LOJA ID] = P.lojaId
WHERE P.cancelado = 'false' AND P.data >= '2026-01-01'
GROUP BY L.LOJAS, CONVERT(DATE, P.data), P.movimentoId

union all

SELECT LOJA AS 'LOJA', CAST([Data Recebimento] AS DATE) AS 'DATA', [Recebido] AS 'VALOR', 'BUTECO' AS 'MARCA'
FROM bd_buteco.dbo.DESCONTOS
WHERE [Data Recebimento] >= '2026-01-01'

union all

SELECT l.lojas AS 'LOJA', CAST(v.DataMovimento AS DATE) AS 'DATA', v.VlrTotal AS 'VALOR', 'SÌRENE' AS 'MARCA'
FROM bd_sirene_2025.dbo.bd_vendas v
LEFT JOIN bd_sirene_2025.dbo.BD_LOJAS_CLOUDFY l ON l.id = v.NrEmpresa
WHERE v.DescSituacao = 'Finalizado' AND v.DataMovimento >= '2026-01-01'

union all

-- Zig: uma transação pode ter mais de uma linha (pagamento dividido ou linha de
-- valor zero), por isso agrupa por transactionId e soma o valor: 1 cupom = 1 transação.
SELECT 'ESP VILLA LOBOS' AS 'LOJA', CAST(MIN(v.date) AS DATE) AS 'DATA', SUM(v.productsValue_float) AS 'VALOR', 'ESPETTO' AS 'MARCA'
FROM bd_zig.dbo.BD_TC v
WHERE v.date > '2026-01-22'
GROUP BY v.transactionId

union all

SELECT 'ESP PENÍNSULA' AS 'LOJA', TRY_CONVERT(DATE, DATA, 103) AS 'DATA', TOT_PAGO AS 'VALOR', 'ESPETTO' AS 'MARCA'
FROM bd_peninsula_frest.dbo.BD_VENDAS
WHERE TRY_CONVERT(DATETIME, DATA, 103) >= '2026-01-01'
