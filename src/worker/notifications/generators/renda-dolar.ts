// Salário em dólar (TASK-0702): recibo de renda fixa em USD, ligado a uma transação dos últimos 3 dias.
import { addDays } from "../../../shared/cycle";
import { formatMoney } from "../../../shared/money";
import { type Generator, linhas, notificacao, SO_DE_MANHA } from "./types";

type Recibo = { id: string; name: string; amount_cents: number; fx_rate: number | null };

const SQL = `SELECT r.id AS id, fi.name AS name, r.amount_cents AS amount_cents, r.fx_rate AS fx_rate
  FROM fixed_income_receipts AS r
  JOIN fixed_incomes AS fi ON fi.id = r.fixed_income_id
  JOIN transactions AS t ON t.id = r.transaction_id
  WHERE fi.household_id = ? AND fi.currency = 'USD' AND t.local_date >= ? AND t.hidden = 0 AND t.removed_at IS NULL`;

// A cotação vem × 10.000; duas casas, com vírgula, por inteiros (sem ponto flutuante).
export const cotacaoComDuasCasas = (fxRate: number): string => formatMoney(Math.round(fxRate / 100));

export const rendaDolar: Generator = {
  kind: "renda_dolar",
  slots: SO_DE_MANHA,
  queries: (db, ctx) => [db.$client.prepare(SQL).bind(ctx.householdId, addDays(ctx.today, -3))],
  build: (ctx, [resultado]) =>
    linhas<Recibo>(resultado).map((r) =>
      notificacao(ctx, "renda_dolar", {
        title: "Salário em dólar chegou",
        body:
          `${r.name} · ${formatMoney(r.amount_cents)} recebidos` +
          (r.fx_rate === null ? "" : ` · cotação de referência ${cotacaoComDuasCasas(r.fx_rate)}`),
        dedupeKey: `renda_dolar:${r.id}`,
      }),
    ),
};
