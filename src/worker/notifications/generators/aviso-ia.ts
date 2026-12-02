// Avisos da assistente (TASK-0702): aviso `ativo` de limite_pct cujo gasto ÷ limite do ciclo atual chegou ao percentual.
// Só lê `alerts`; criar e responder avisos é da TASK-0504.
import { formatMoney } from "../../../shared/money";
import { type Generator, linhas, notificacao, SO_DE_MANHA } from "./types";

type Aviso = { id: string; threshold: number };

const SQL = `SELECT id, threshold FROM alerts
  WHERE household_id = ? AND kind = 'limite_pct' AND status = 'ativo' AND enabled = 1`;

export const avisoIa: Generator = {
  kind: "aviso_ia",
  slots: SO_DE_MANHA,
  queries: (db, ctx) => [db.$client.prepare(SQL).bind(ctx.householdId)],
  needsCycle: (_ctx, [resultado]) => linhas<Aviso>(resultado).length > 0,
  build(ctx, [resultado], { cycle }) {
    const limite = cycle?.spendLimitCents;
    if (cycle === undefined || limite === null || limite === undefined || limite <= 0) return [];
    return linhas<Aviso>(resultado)
      .filter((a) => cycle.spentCents * 100 >= a.threshold * limite)
      .map((a) =>
        notificacao(ctx, "aviso_ia", {
          title: `O gasto passou de ${a.threshold}% do limite`,
          body: `${formatMoney(cycle.spentCents)} de ${formatMoney(limite)} no ciclo.`,
          dedupeKey: `aviso_ia:${a.id}:${cycle.cycle.key}`,
        }),
      );
  },
};
