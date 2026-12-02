// Fatura paga (TASK-0702): faturas que passaram a `paga` nos últimos 3 dias.
import { addDays } from "../../../shared/cycle";
import { formatMoney } from "../../../shared/money";
import { ddmm, type Generator, linhas, linkDoTipo, notificacao, SO_DE_MANHA } from "./types";

type Fatura = { id: string; card_id: string; card_name: string; amount_cents: number; paid_on: string };

const SQL = `SELECT b.id AS id, c.id AS card_id, c.name AS card_name, COALESCE(b.amount_cents, 0) AS amount_cents, b.paid_on AS paid_on
  FROM bills AS b
  JOIN cards AS c ON c.id = b.card_id
  JOIN bank_items AS bi ON bi.id = c.bank_item_id
  JOIN pluggy_connections AS pc ON pc.id = bi.connection_id
  WHERE pc.household_id = ? AND b.status = 'paga' AND b.paid_on >= ?`;

export const faturaPaga: Generator = {
  kind: "fatura_paga",
  slots: SO_DE_MANHA,
  queries: (db, ctx) => [db.$client.prepare(SQL).bind(ctx.householdId, addDays(ctx.today, -3))],
  build: (ctx, [resultado]) =>
    linhas<Fatura>(resultado).map((f) =>
      notificacao(ctx, "fatura_paga", {
        title: `Fatura ${f.card_name} paga`,
        body: `${formatMoney(f.amount_cents)} · paga em ${ddmm(f.paid_on)}`,
        dedupeKey: `fatura_paga:${f.id}`,
        link: linkDoTipo("fatura_paga", ":cardId", f.card_id),
      }),
    ),
};
