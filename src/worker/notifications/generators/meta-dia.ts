// Meta do dia (TASK-0702): o "Pode gastar hoje" abaixo da "Meta por dia" do Início. Nulo não avisa.
import { formatMoney } from "../../../shared/money";
import { type Generator, notificacao, TODOS_OS_HORARIOS } from "./types";

export const metaDia: Generator = {
  kind: "meta_dia",
  slots: TODOS_OS_HORARIOS,
  queries: () => [],
  needsCycle: () => true,
  build(ctx, _resultados, { cycle }) {
    if (cycle === undefined) return [];
    const { canSpendDiffCents, canSpendTodayCents, dailyTargetCents } = cycle;
    if (canSpendDiffCents === null || canSpendDiffCents >= 0) return [];
    if (canSpendTodayCents === null || dailyTargetCents === null) return [];
    return [
      notificacao(ctx, "meta_dia", {
        title: "Abaixo da meta de hoje",
        body: `Pode gastar hoje: ${formatMoney(canSpendTodayCents)} · meta por dia: ${formatMoney(dailyTargetCents)}`,
        dedupeKey: `meta_dia:${ctx.today}:${ctx.slot}`,
      }),
    ];
  },
};
