// Contas pendentes (TASK-0804, decisão da TASK-0405): a fonte única da lista e do total do "Falta depositar".
// Faturas fechadas (e não pagas) de cartões de bancos conectados, e ocorrências de contas fixas pendentes que não são de
// cartão (a compra de cartão já está na fatura). Os dois SQL têm a mesma condição, e os mesmos 4 parâmetros:
// pendingPayablesParams(lar, chaveDoCicloAtual).

const PENDENTES = `
  SELECT 'fatura' AS kind, b.id AS id, b.cycle_key AS cycle_key, b.due_on AS due_on,
    COALESCE(b.amount_cents, 0) AS amount_cents
  FROM bills AS b
  JOIN cards AS c ON c.id = b.card_id
  JOIN bank_items AS bi ON bi.id = c.bank_item_id
  JOIN pluggy_connections AS pc ON pc.id = bi.connection_id
  WHERE pc.household_id = ? AND bi.disconnected_at IS NULL AND b.status = 'fechada' AND b.cycle_key <= ?
  UNION ALL
  SELECT 'conta' AS kind, o.id AS id, o.cycle_key AS cycle_key, o.due_on AS due_on, o.expected_cents AS amount_cents
  FROM fixed_bill_occurrences AS o
  JOIN fixed_bills AS fb ON fb.id = o.fixed_bill_id
  WHERE fb.household_id = ? AND o.status = 'pendente' AND o.cycle_key <= ? AND fb.payment_method <> 'cartao'
    AND fb.archived_at IS NULL`;

export const pendingPayablesListSql = `SELECT kind, id, cycle_key, due_on, amount_cents FROM (${PENDENTES})
  ORDER BY due_on IS NULL, due_on, id`;

export const pendingPayablesTotalSql = `SELECT COALESCE(SUM(amount_cents), 0) AS total FROM (${PENDENTES})`;

export const pendingPayablesParams = (
  householdId: string,
  cycleKey: string,
): [string, string, string, string] => [householdId, cycleKey, householdId, cycleKey];
