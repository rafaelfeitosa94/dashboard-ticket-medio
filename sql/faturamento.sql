-- Faturamento e TC (consulta original, sem alterações).
-- extract.py divide esta consulta nas linhas "UNION ALL", roda cada ramo
-- separadamente com o filtro DATA_HORA >= 2026-01-01 e agrega por loja/dia.
-- (Rodar o UNION ALL inteiro de uma vez leva ~11 min no servidor; ramo a ramo leva ~40 s.)

SELECT * from vw_faturamento_bendito

where DATA_HORA >= '2026-01-01'

UNION ALL

-- Consulta 1: Tabela VENDAS de bd_bendito
SELECT
    bd_bendito.dbo.LOJAS_BENDITO.LOJAS AS 'LOJA',
    bd_bendito.dbo.VENDAS.Column1#dataContabil AS 'DATA_HORA',
    (Column1#vlTotalRecebido - Column1#vlAcrescimo - Column1#vlTrocoDinheiro) AS 'FATURAMENTO',
    YEAR(bd_bendito.dbo.VENDAS.Column1#dataContabil) AS 'ANO',
    MONTH(bd_bendito.dbo.VENDAS.Column1#dataContabil) AS 'MES',
    CAST('BENDITO' AS VARCHAR(20)) AS 'MARCA',
    Column1#numPessoas AS 'TC',
    bd_bendito.dbo.LOJAS_BENDITO.MUNICÍPIO AS 'MUNICÍPIO',
	bd_bendito.dbo.VENDAS.Column1#modoVendaId AS 'TIPO VENDA',
	bd_bendito.dbo.LOJAS_BENDITO.UF
FROM
    bd_bendito.dbo.VENDAS
LEFT JOIN
    bd_bendito.dbo.LOJAS_BENDITO ON bd_bendito.dbo.VENDAS.Column1#loja = bd_bendito.dbo.LOJAS_BENDITO.ID
WHERE
    Column1#cancelado = 'false' and Column1#dataContabil between '2022-01-02' and '2025-03-24'

UNION ALL

-- Consulta 2: Tabela TC_HORA de bd_buteco
select * from dbo.buteco_novo

where DATA_HORA >= '2026-01-01'


UNION ALL

SELECT DISTINCT
    P.LOJA AS 'LOJA',
    P.DATA AS 'DATA_HORA',
    P.[Faturamento Bruto] 'FATURAMENTO',
    YEAR(P.DATA) AS 'ANO',
    MONTH(P.DATA) AS 'MES',
    CAST('ESPETTO' AS VARCHAR(20)) AS 'MARCA',
    P.[TOTAL CLIENTES] AS 'TC',
    L.MUNICÍPIO AS 'MUNICÍPIO',
	'3' AS 'TIPO VENDA',
	L.UF
FROM
    bd_espetto.dbo.[BD VENDAS] P
LEFT JOIN
    bd_espetto.dbo.BD_LOJAS L ON P.LOJA = L.LOJAS
WHERE
    P.DATA >= '2026-01-01' and p.LOJA = 'ESP AEROPORTO SALVADOR'

UNION ALL

-- Consulta 3: Tabela BD VENDAS de bd_espetto
SELECT DISTINCT
    P.LOJA AS 'LOJA',
    P.DATA AS 'DATA_HORA',
    P.[Faturamento Bruto] - P.DELIVERY AS 'FATURAMENTO',
    YEAR(P.DATA) AS 'ANO',
    MONTH(P.DATA) AS 'MES',
    CAST('ESPETTO' AS VARCHAR(20)) AS 'MARCA',
    P.[TOTAL CLIENTES] AS 'TC',
    L.MUNICÍPIO AS 'MUNICÍPIO',
	'3' AS 'TIPO VENDA',
	L.UF
FROM
    bd_espetto.dbo.[BD VENDAS] P
LEFT JOIN
    bd_espetto.dbo.BD_LOJAS L ON P.LOJA = L.LOJAS
WHERE
    P.DATA >= '2022-01-01' and p.LOJA = 'ESP SANTOS'

UNION ALL


select * from mane_2025_mais1

where DATA_HORA >= '2026-01-01'


union ALL

SELECT * from vw_faturamento_espetto_CORRIGIDA3

where DATA_HORA >= '2026-01-01'


UNION ALL

SELECT * FROM vw_faturamento_buteco_CORRIGIDA3

where DATA_HORA >= '2026-01-01'


UNION ALL

select * from vendas_sirene

where DATA_HORA >= '2026-01-01'


union all


select * from villa_lobos_salao

where DATA_HORA >= '2026-01-01'


union all

select * from faturamento_peninsula

where DATA_HORA >= '2026-01-01'
