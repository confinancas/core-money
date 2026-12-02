// Pix recebido (TASK-0702): Pix dos últimos 3 dias sem classificação nem regra, até 5 por dia, os mais recentes.
import { addDays } from "../../../shared/cycle";
import { formatMoney } from "../../../shared/money";
import { type Generator, linhas, linkDoTipo, notificacao, SO_DE_MANHA } from "./types";

type Pix = { id: string; counterparty_name: string | null; amount_cents: number };

const SQL = `SELECT id, counterparty_name, amount_cents FROM (
    SELECT t.id AS id, t.counterparty_name AS counterparty_name, t.amount_cents AS amount_cents,
      ROW_NUMBER() OVER (PARTITION BY t.local_date ORDER BY t.occurred_at DESC, t.id DESC) AS posicao
    FROM transactions AS t
    WHERE t.household_id = ? AND t.local_date >= ? AND t.movement = 'pix_recebido' AND t.income_kind IS NULL
      AND t.rule_id IS NULL AND t.hidden = 0 AND t.removed_at IS NULL AND t.is_backfill = 0)
  WHERE posicao <= 5`;

export const pixRecebido: Generator = {
  kind: "pix_recebido",
  slots: SO_DE_MANHA,
  queries: (db, ctx) => [db.$client.prepare(SQL).bind(ctx.householdId, addDays(ctx.today, -3))],
  build: (ctx, [resultado]) =>
    linhas<Pix>(resultado).map((p) => {
      const nome = p.counterparty_name?.trim();
      return notificacao(ctx, "pix_recebido", {
        title: nome ? `Pix recebido de ${nome}` : "Pix recebido",
        body: `${formatMoney(p.amount_cents, "always")} · toque para classificar`,
        dedupeKey: `pix_recebido:${p.id}`,
        link: linkDoTipo("pix_recebido", ":transactionId", p.id),
      });
    }),
};
