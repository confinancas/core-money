import type { PixDoMes } from "../../shared/api/reports";
import { todayInSaoPaulo } from "../../shared/cycle";
import { displayName } from "../../shared/transactions/display-name";
import { COUNTS_SQL } from "../cycle/predicates";
import type { Db } from "../db/client";

// Pix do ciclo (TASK-1001; reaproveitado pela TASK-1003). Só o Pix enviado, não oculto e de tipo diferente de Metas e
// Investimentos: o que dava para ter passado no cartão. Boleto, débito e TED ficam fora. Alias t de transactions.
const PIX_TIPO_SQL = `t.movement = 'pix_enviado' AND COALESCE(t.spend_type, 'prazeres') NOT IN ('metas', 'investimentos')`;
export const PIX_DO_CICLO_SQL = `(${COUNTS_SQL}) AND ${PIX_TIPO_SQL}`;
// O mesmo Pix, mais os ocultos (a lista da tela Pix do mês mostra os ocultos riscados).
export const PIX_COM_OCULTOS_SQL = `t.removed_at IS NULL AND ${PIX_TIPO_SQL}`;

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

// Tela Pix do mês (TASK-1003). Totais só dos não ocultos (mesmo predicado do relatório); ocultos só na lista e na contagem.
// Binds: household_id, cycle_key.
const SQL_PIX_RESUMO = `SELECT COALESCE(-SUM(CASE WHEN t.hidden = 0 THEN t.amount_cents END), 0) AS cents,
    COUNT(CASE WHEN t.hidden = 0 THEN 1 END) AS n,
    COALESCE(-SUM(CASE WHEN t.hidden = 0 AND t.card_would_accept = 1 THEN t.amount_cents END), 0) AS accept_cents,
    COUNT(CASE WHEN t.hidden = 1 THEN 1 END) AS hidden_n
  FROM transactions AS t WHERE t.household_id = ? AND t.cycle_key = ? AND ${PIX_COM_OCULTOS_SQL}`;

const LIMITE_DA_LISTA = 500;
const SQL_PIX_LISTA = `SELECT t.id AS id, t.custom_name AS custom_name, t.counterparty_name AS counterparty_name,
    t.original_description AS original_description, t.movement AS movement, t.local_date AS local_date,
    t.amount_cents AS amount_cents, t.card_would_accept AS card_would_accept, t.hidden AS hidden, c.name AS category_name
  FROM transactions AS t LEFT JOIN categories AS c ON c.id = t.category_id AND c.household_id = t.household_id
  WHERE t.household_id = ? AND t.cycle_key = ? AND ${PIX_COM_OCULTOS_SQL}
  ORDER BY ABS(t.amount_cents) DESC, t.local_date DESC, t.id LIMIT ${LIMITE_DA_LISTA}`;

// Ciclo do lar, fechado ou em andamento, com ao menos uma transação.
const SQL_CICLO_COM_TRANSACAO = `SELECT c.key AS key, c.starts_on AS starts_on, c.ends_on AS ends_on FROM cycles AS c
  WHERE c.household_id = ? AND c.key = ? AND c.starts_on <= ?
    AND EXISTS (SELECT 1 FROM transactions AS t WHERE t.household_id = c.household_id AND t.cycle_key = c.key AND t.removed_at IS NULL)`;

// null: ciclo inexistente, futuro, sem transação ou de outro lar (a rota responde 404).
export async function listCyclePix(
  db: Db,
  householdId: string,
  cycleKey: string,
  now: Date = new Date(),
): Promise<PixDoMes | null> {
  const hoje = todayInSaoPaulo(now);
  const c = db.$client;
  const l = await c
    .prepare(SQL_CICLO_COM_TRANSACAO)
    .bind(householdId, cycleKey, hoje)
    .first<{ key: string; starts_on: string; ends_on: string }>();
  if (l === null) return null;
  const ciclo = { key: l.key, startsOn: l.starts_on, endsOn: l.ends_on };
  const [resumo, lista] = await c.batch([
    c.prepare(SQL_PIX_RESUMO).bind(householdId, ciclo.key),
    c.prepare(SQL_PIX_LISTA).bind(householdId, ciclo.key),
  ]);
  const r = (resumo?.results?.[0] ?? { cents: 0, n: 0, accept_cents: 0, hidden_n: 0 }) as {
    cents: number;
    n: number;
    accept_cents: number;
    hidden_n: number;
  };
  const linhas = (lista?.results ?? []) as {
    id: string;
    custom_name: string | null;
    counterparty_name: string | null;
    original_description: string;
    movement: string;
    local_date: string;
    amount_cents: number;
    card_would_accept: number | null;
    hidden: number;
    category_name: string | null;
  }[];
  return {
    cycle: { key: ciclo.key, startsOn: ciclo.startsOn, endsOn: ciclo.endsOn, closed: ciclo.endsOn < hoje },
    totalCents: r.cents,
    count: r.n,
    cardWouldAcceptCents: r.accept_cents,
    hiddenCount: r.hidden_n,
    items: linhas.map((l) => ({
      id: l.id,
      name: displayName({
        customName: l.custom_name,
        movement: l.movement,
        counterpartyName: l.counterparty_name,
        originalDescription: l.original_description,
      }),
      localDate: l.local_date,
      categoryName: l.category_name,
      amountCents: l.amount_cents,
      cardWouldAccept: l.card_would_accept === 1,
      hidden: l.hidden === 1,
    })),
  };
}
