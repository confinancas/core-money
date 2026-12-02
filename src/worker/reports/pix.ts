import { COUNTS_SQL } from "../cycle/predicates";

// Pix do ciclo (TASK-1001; reaproveitado pela TASK-1003). Só o Pix enviado, não oculto e de tipo diferente de Metas e
// Investimentos: o que dava para ter passado no cartão. Boleto, débito e TED ficam fora. Alias t de transactions.
export const PIX_DO_CICLO_SQL = `(${COUNTS_SQL}) AND t.movement = 'pix_enviado'
  AND COALESCE(t.spend_type, 'prazeres') NOT IN ('metas', 'investimentos')`;

// Total (em centavos positivos) e quantidade. Binds: household_id, cycle_key.
export const SQL_PIX_TOTAL = `SELECT COALESCE(-SUM(t.amount_cents), 0) AS cents, COUNT(*) AS n
  FROM transactions AS t WHERE t.household_id = ? AND t.cycle_key = ? AND ${PIX_DO_CICLO_SQL}`;

// Os maiores Pix (valor desc, data desc). Binds: household_id, cycle_key, limite.
export const SQL_PIX_MAIORES = `SELECT t.id AS id, t.custom_name AS custom_name, t.counterparty_name AS counterparty_name,
    t.original_description AS original_description, t.movement AS movement, t.local_date AS local_date,
    t.amount_cents AS amount_cents, t.card_would_accept AS card_would_accept, c.name AS category_name
  FROM transactions AS t LEFT JOIN categories AS c ON c.id = t.category_id AND c.household_id = t.household_id
  WHERE t.household_id = ? AND t.cycle_key = ? AND ${PIX_DO_CICLO_SQL}
  ORDER BY t.amount_cents ASC, t.local_date DESC, t.id LIMIT ?`;
