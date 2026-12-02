-- Cupons por loja/data/hora (consulta original, sem alterações).
-- extract.py divide esta consulta nas linhas "UNION ALL", roda cada ramo
-- separadamente com o filtro DATA >= 2026-01-01 e soma os cupons por loja/dia.

SELECT
    lojas AS 'LOJA',
    dataVenda AS 'DATA',
    DATEPART(HOUR, horFechamento) AS 'HORA',
    COUNT(DISTINCT controle) AS 'CUPONS',
    'ESPETTO' AS 'MARCA'
FROM
    bd_espetto_2025.dbo.BD_tc_V2 p
JOIN
    bd_espetto_2025.dbo.BD_LOJAS_DEGUST l
    ON l.id = p.codLoja
WHERE
    cancelada = 'N'
    AND dataVenda >= '2025-03-01'
GROUP BY
    lojas,
    dataVenda,
    DATEPART(HOUR, horFechamento)

union all

SELECT
    lojas AS 'LOJA',
    dataVenda AS 'DATA',
    DATEPART(HOUR, horFechamento) AS 'HORA',
    COUNT(DISTINCT controle) AS 'CUPONS',
    'MANÉ' AS 'MARCA'
FROM
    bd_mane_2025.dbo.BD_tc_V2 p
JOIN
    bd_mane_2025.dbo.BD_LOJAS_DEGUST l
    ON l.id = p.codLoja
WHERE
    cancelada = 'N'
    AND dataVenda >= '2025-03-01'
GROUP BY
    lojas,
    dataVenda,
    DATEPART(HOUR, horFechamento)

union all

SELECT
    lojas AS 'LOJA',
    dataVenda AS 'DATA',
    DATEPART(HOUR, horFechamento) AS 'HORA',
    COUNT(DISTINCT controle) AS 'CUPONS',
    'BENDITO' AS 'MARCA'
FROM
    bd_bendito_2025.dbo.BD_tc_V2 p
JOIN
    bd_bendito_2025.dbo.BD_LOJAS_DEGUST l
    ON l.id = p.codLoja
WHERE
    cancelada = 'N'
    AND dataVenda >= '2025-02-08'
GROUP BY
    lojas,
    dataVenda,
    DATEPART(HOUR, horFechamento)

union all

SELECT
    bd_bendito.dbo.LOJAS_BENDITO.LOJAS AS 'LOJA',
    bd_bendito.dbo.VENDAS.Column1#dataContabil AS 'DATA',
	bd_bendito.dbo.VENDAS.Column1#hora as 'HORA',
    COUNT(bd_bendito.dbo.VENDAS.Column1#operacaoId) AS 'CUPONS',
    CAST('BENDITO' AS VARCHAR(20)) AS 'MARCA'
FROM
    bd_bendito.dbo.VENDAS
LEFT JOIN
    bd_bendito.dbo.LOJAS_BENDITO ON bd_bendito.dbo.VENDAS.Column1#loja = bd_bendito.dbo.LOJAS_BENDITO.ID
WHERE
    Column1#cancelado = 'false' and Column1#dataContabil < '2025-03-24'

	GROUP BY bd_bendito.dbo.LOJAS_BENDITO.LOJAS,
			bd_bendito.dbo.VENDAS.Column1#dataContabil,
			Bd_bendito.dbo.VENDAS.Column1#hora

UNION ALL


SELECT
    [LOJAS PARA] AS 'LOJA',
 CAST(PersonalizarvendasdocumentodatHoraEmissao AS DATE) AS 'DATA',
 DATEPART(HOUR, PersonalizarvendasdocumentodatHoraEmissao) AS 'HORA',
    COUNT(distinct Personalizarvendasdocumentocontrole) AS 'CUPONS',
    'MANÉ' AS 'MARCA'
FROM bd_mane.dbo.MANE_DOCUMENTO
LEFT JOIN bd_mane.dbo.LOJAS_MANE
    ON bd_mane.dbo.LOJAS_MANE.[COD# DEGUST] = PersonalizarvendasdocumentocodLoja
	and bd_mane.dbo.LOJAS_MANE.codfranqueador = bd_mane.dbo.MANE_DOCUMENTO.PersonalizarvendasdocumentocodFranqueador
WHERE
    PersonalizarvendasdocumentochaveCancelamento = ''
    AND PersonalizarvendasdocumentodatHoraEmissao >= '2024-01-01'
    AND PersonalizarvendasdocumentodatHoraEmissao < '2025-02-28'
GROUP BY
    [LOJAS PARA],
    PersonalizarvendasdocumentodatHoraEmissao,
    PersonalizarvendasdocumentodatHoraEmissao

UNION ALL

SELECT
    L.LOJAS AS 'LOJA',
    CONVERT(DATE, P.data) AS 'DATA',
    DATEPART(HOUR, P.dataHora) AS 'HORA',
    COUNT(DISTINCT P.movimentoId) AS 'CUPONS',
    'ESPETTO' AS 'MARCA'
FROM bd_espetto.dbo.[PRODUTOS SW] P
JOIN bd_espetto.dbo.BD_LOJAS L
    ON L.[LOJA ID] = P.lojaId
WHERE P.cancelado = 'false'
  AND P.data >= '2022-01-01'
GROUP BY
    L.LOJAS,
    CONVERT(DATE, P.data),
    DATEPART(HOUR, P.dataHora)

UNION ALL

select LOJA,
CAST([Data Recebimento] AS DATE) AS DATA,
DATEPART(HOUR, [Data Recebimento]) as HORA,
COUNT(DISTINCT Pedido) as CUPONS,
'BUTECO' AS 'MARCA'

from bd_buteco.dbo.DESCONTOS

GROUP BY LOJA, [Data Recebimento]

union all

SELECT
    lojas AS 'LOJA',
    dataVenda AS 'DATA',
    DATEPART(HOUR, horFechamento) AS 'HORA',
    COUNT(DISTINCT controle) AS 'CUPONS',
    'BUTECO' AS 'MARCA'
FROM
    bd_buteco_2025.dbo.BD_tc_V2 p
JOIN
    bd_buteco_2025.dbo.BD_LOJAS_DEGUST l
    ON l.id = p.codLoja
WHERE
    cancelada = 'N'
    AND dataVenda >= '2025-11-24'
GROUP BY
    lojas,
    dataVenda,
    DATEPART(HOUR, horFechamento)

union all

select l.lojas as LOJA,
		v.DataMovimento as DATA,
		HORA = LEFT(v.HrAbertura, 2),
		count(DISTINCT v.NrCupom) as CUPONS,
		'SÌRENE' as 'MARCA'

from bd_sirene_2025.dbo.bd_vendas v
left join bd_sirene_2025.dbo.BD_LOJAS_CLOUDFY l
on l.id = v.NrEmpresa

WHERE V.DescSituacao = 'Finalizado'

group by l.lojas, v.DataMovimento, v.HrAbertura, v.NrCupom, V.Setor

union all

select * from cupons_villa_lobos

union all

select * from cupons_hora_peninsula
