-- Estorno de compra no cartão gravado como pagamento de fatura: o Inter manda a operação PAGAMENTO também no estorno,
-- e a classificação o tratava como pagamento feito por terceiro (entrada de Pix). A regra nova (ehPagamentoDeFatura,
-- src/worker/bank/map.ts) só aceita PAGAMENTO com "PAGAMENTO", "PAGTO" ou "PGTO" no texto; esta migração corrige as linhas já
-- gravadas com a mesma condição. Linha travada pelo casal (movement_locked) ou ligada a um recebimento de renda fica
-- como está. Saem as marcas de renda (do casal e da IA) e o oculto por reembolso, que a IA pôs por ser entrada: oculto, o
-- estorno não abateria o gasto. O tipo é o padrão das saídas, como os outros estornos recebem na gravação.
UPDATE transactions
SET movement = 'estorno',
  movement_original = NULL,
  income_kind = NULL,
  income_subtype = NULL,
  fixed_income_id = NULL,
  ai_income_kind = NULL,
  ai_income_subtype = NULL,
  ai_fixed_income_id = NULL,
  categorized_by = CASE WHEN category_id IS NULL THEN NULL ELSE categorized_by END,
  categorized_at = CASE WHEN category_id IS NULL THEN NULL ELSE categorized_at END,
  hidden = CASE WHEN hidden_reason = 'reembolso_terceiros' THEN 0 ELSE hidden END,
  hidden_reason = CASE WHEN hidden_reason = 'reembolso_terceiros' THEN NULL ELSE hidden_reason END,
  spend_type = COALESCE(spend_type, 'prazeres'),
  spend_type_source = COALESCE(spend_type_source, 'padrao')
WHERE card_id IS NOT NULL
  AND amount_cents > 0
  AND movement_locked = 0
  AND provider_operation_type = 'PAGAMENTO'
  AND COALESCE(provider_category, '') <> 'Credit card payment'
  AND UPPER(original_description) NOT LIKE '%PAGAMENTO%'
  AND UPPER(original_description) NOT LIKE '%PAGTO%'
  AND UPPER(original_description) NOT LIKE '%PGTO%'
  AND NOT EXISTS (SELECT 1 FROM fixed_income_receipts AS r WHERE r.transaction_id = transactions.id)
  AND movement IN ('pagamento_fatura', 'pix_recebido');
