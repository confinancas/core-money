// Contas pendentes (TASK-0804, decisão da TASK-0405): a fonte única da lista e do total do "Falta depositar".
// Faturas fechadas (e não pagas) de cartões de bancos conectados, sem outra mais nova do banco no mesmo cartão (o que
// faltou pagar o banco já cobrou nela; a sintética é estimativa do app e não esconde uma de verdade), e ocorrências de contas fixas pendentes que não são de
// cartão (a compra de cartão já está na fatura). Os dois SQL têm a mesma condição, e os mesmos 4 parâmetros:
// pendingPayablesParams(lar, chaveDoCicloAtual). A lista traz também as colunas que a tela de Contas do mês mostra
// (TASK-0405); elas não entram na soma.

const PENDENTES = `
  SELECT 'fatura' AS kind, b.id AS id, b.cycle_key AS cycle_key, b.due_on AS due_on,
    COALESCE(b.amount_cents, 0) AS amount_cents,
    c.id AS card_id, bi.institution_name AS institution_name, c.last4 AS last4,
    (SELECT COUNT(*) FROM cards AS c2 WHERE c2.bank_item_id = c.bank_item_id) AS cards_in_bank,
    NULL AS fixed_bill_id, NULL AS name, NULL AS payment_method
  FROM bills AS b
  JOIN cards AS c ON c.id = b.card_id
  JOIN bank_items AS bi ON bi.id = c.bank_item_id
  JOIN pluggy_connections AS pc ON pc.id = bi.connection_id
  WHERE pc.household_id = ? AND bi.disconnected_at IS NULL AND b.status = 'fechada' AND b.cycle_key <= ?
    AND NOT EXISTS (SELECT 1 FROM bills AS n WHERE n.card_id = b.card_id AND n.status IN ('fechada', 'paga')
      AND n.closes_on > b.closes_on AND substr(n.id, 1, 5) <> 'sint:')
  UNION ALL
  SELECT 'conta' AS kind, o.id AS id, o.cycle_key AS cycle_key, o.due_on AS due_on, o.expected_cents AS amount_cents,
    NULL AS card_id, NULL AS institution_name, NULL AS last4, NULL AS cards_in_bank,
    fb.id AS fixed_bill_id, fb.name AS name, fb.payment_method AS payment_method
  FROM fixed_bill_occurrences AS o
  JOIN fixed_bills AS fb ON fb.id = o.fixed_bill_id
  WHERE fb.household_id = ? AND o.status = 'pendente' AND o.cycle_key <= ? AND fb.payment_method <> 'cartao'
    AND fb.archived_at IS NULL`;

export const pendingPayablesListSql = `SELECT * FROM (${PENDENTES})
  ORDER BY due_on IS NULL, due_on, id`;

export const pendingPayablesTotalSql = `SELECT COALESCE(SUM(amount_cents), 0) AS total FROM (${PENDENTES})`;

export const pendingPayablesParams = (
  householdId: string,
  cycleKey: string,
): [string, string, string, string] => [householdId, cycleKey, householdId, cycleKey];
