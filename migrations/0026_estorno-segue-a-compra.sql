-- Estorno no cartão sem categoria (TASK-0228): o crédito que devolve ou desconta uma compra leva a categoria e o tipo dela,
-- e sai da fila. O Itaú devolve parte da mensalidade do cartão como "Redução Mensalidade - Plano do cartão", que ficava na
-- fila todo mês e abatia o gasto sem categoria. A condição é a de ligarEstornosACompraStmt
-- (src/worker/categorization/apply.ts): compra do mesmo cartão, de 62 dias antes até o dia do estorno, já com categoria, com
-- o mesmo nome ou com o nome depois de "Redução ". Ganha a de mesmo valor, depois a mais recente. O tipo escolhido na
-- própria linha fica.
UPDATE transactions AS t
SET category_id = p.category_id,
  spend_type = CASE WHEN t.spend_type_source = 'escolhido' THEN t.spend_type ELSE p.spend_type END,
  spend_type_source = CASE WHEN t.spend_type_source = 'escolhido' THEN t.spend_type_source
    WHEN p.spend_type_source IN ('escolhido', 'regra') THEN 'regra' ELSE p.spend_type_source END,
  categorized_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
  categorized_by = 'estorno',
  rule_id = NULL
FROM transactions AS p
WHERE t.card_id IS NOT NULL
  AND t.movement = 'estorno'
  AND t.removed_at IS NULL
  AND t.category_id IS NULL
  AND t.establishment_key NOT LIKE 'IOF %'
  AND p.id = (SELECT c.id FROM transactions AS c
    WHERE c.household_id = t.household_id
      AND c.establishment_key IN (t.establishment_key,
        CASE WHEN t.establishment_key LIKE 'REDUCAO %' THEN substr(t.establishment_key, 9) END)
      AND +c.card_id = t.card_id AND +c.local_date BETWEEN date(t.local_date, '-62 days') AND t.local_date
      AND c.movement = 'compra' AND c.removed_at IS NULL AND c.category_id IS NOT NULL
    ORDER BY c.amount_cents = -t.amount_cents DESC, c.local_date DESC, c.id LIMIT 1);
