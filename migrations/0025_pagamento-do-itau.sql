-- Pagamento da fatura do Itaú gravado como estorno (TASK-0226): o Itaú manda o pagamento com a operação OUTROS e o texto
-- "Pagamento PIX" ou "PAGAMENTO COM SALDO", e a regra antiga só olhava o texto na operação PAGAMENTO. Como estorno, o
-- pagamento abatia o gasto do ciclo e deixava negativo o gasto da fatura. A regra nova (ehPagamentoDeFatura,
-- src/worker/bank/map.ts) aceita fora do PAGAMENTO o texto que começa pela palavra, e esta migração usa a mesma condição.
-- Primeiro a saída da conta do lar que pagou, o par do R2 (src/worker/bank/classify-rules.ts): mesmo valor, até 5 dias, e
-- um único par de cada lado. Sem isso, o Pix que pagou a fatura passaria a contar como gasto, porque o estorno do cartão
-- deixa de abater. A conciliação de cada atualização só refaz os últimos 15 dias. A saída protegida (oculta, travada ou
-- marcada por uma pessoa) fica como está, mas conta como par. O tipo padrão sai, como na conciliação.
WITH cartao AS (
  SELECT id, household_id, amount_cents, local_date FROM transactions
  WHERE card_id IS NOT NULL AND amount_cents > 0 AND removed_at IS NULL AND movement = 'estorno' AND movement_locked = 0
    AND (UPPER(LTRIM(original_description)) LIKE 'PAGAMENTO%' OR UPPER(LTRIM(original_description)) LIKE 'PAGTO%'
      OR UPPER(LTRIM(original_description)) LIKE 'PGTO%')
    AND COALESCE(provider_operation_type, '') NOT IN ('ESTORNO', 'CASHBACK')
    AND NOT EXISTS (SELECT 1 FROM fixed_income_receipts AS r WHERE r.transaction_id = transactions.id)
),
saida AS (
  SELECT id, household_id, amount_cents, local_date FROM transactions
  WHERE account_id IS NOT NULL AND amount_cents < 0 AND removed_at IS NULL AND bank_item_id <> 'manual:' || household_id
    AND COALESCE(movement_original, movement) IN ('boleto', 'pix_enviado', 'ted_enviada', 'debito', 'outro')
),
par AS (
  SELECT c.id AS cartao_id, s.id AS saida_id FROM cartao AS c JOIN saida AS s
    ON s.household_id = c.household_id AND s.amount_cents = -c.amount_cents
    AND ABS(julianday(s.local_date) - julianday(c.local_date)) <= 5
)
UPDATE transactions
SET movement_original = COALESCE(movement_original, movement),
  movement = 'pagamento_fatura',
  spend_type = CASE WHEN spend_type_source = 'padrao' THEN NULL ELSE spend_type END,
  spend_type_source = CASE WHEN spend_type_source = 'padrao' THEN NULL ELSE spend_type_source END
WHERE id IN (
    SELECT saida_id FROM par
    WHERE cartao_id IN (SELECT cartao_id FROM par GROUP BY cartao_id HAVING COUNT(*) = 1)
      AND saida_id IN (SELECT saida_id FROM par GROUP BY saida_id HAVING COUNT(*) = 1)
  )
  AND movement <> 'pagamento_fatura'
  AND hidden = 0
  AND movement_locked = 0
  AND (categorized_by IS NULL OR categorized_by IN ('regra', 'ia', 'iof'));
--> statement-breakpoint
-- Depois a linha do cartão, que passa a ter o pagamento como movimento de origem, como a gravação nova faz. Linha travada
-- pelo casal ou ligada a um recebimento de renda fica como está, como na 0022. Sem par, o pagamento fica como pagamento,
-- e não como pagamento por terceiro: fora dos 15 dias, ninguém confirmaria essa renda.
UPDATE transactions
SET movement = 'pagamento_fatura',
  movement_original = NULL,
  spend_type = CASE WHEN spend_type_source = 'padrao' THEN NULL ELSE spend_type END,
  spend_type_source = CASE WHEN spend_type_source = 'padrao' THEN NULL ELSE spend_type_source END
WHERE card_id IS NOT NULL
  AND amount_cents > 0
  AND movement = 'estorno'
  AND movement_locked = 0
  AND (UPPER(LTRIM(original_description)) LIKE 'PAGAMENTO%' OR UPPER(LTRIM(original_description)) LIKE 'PAGTO%'
    OR UPPER(LTRIM(original_description)) LIKE 'PGTO%')
  AND COALESCE(provider_operation_type, '') NOT IN ('ESTORNO', 'CASHBACK')
  AND NOT EXISTS (SELECT 1 FROM fixed_income_receipts AS r WHERE r.transaction_id = transactions.id);
