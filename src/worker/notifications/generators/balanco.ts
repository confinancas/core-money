// Lembrete do balanço (TASK-0702): no último dia do ciclo, enquanto o balanço não foi concluído.
import { formatMoney } from "../../../shared/money";
import { type Generator, notificacao, SO_DE_MANHA } from "./types";

export const balanco: Generator = {
  kind: "balanco",
  slots: SO_DE_MANHA,
  queries: () => [],
  needsCycle: (ctx, _r, ciclo) =>
    ciclo !== null && ciclo.ends_on === ctx.today && ciclo.balance_closed_at === null,
  build(ctx, _resultados, { cycle }) {
    if (cycle === undefined || cycle.cycle.endsOn !== ctx.today || cycle.deposit?.balanceClosedAt) return [];
    const falta = cycle.deposit?.neededCents ?? 0;
    let body = "As contas do ciclo estão cobertas. Concluam o balanço do mês.";
    if (falta > 0) body = `Falta depositar ${formatMoney(falta)} para cobrir as contas do ciclo.`;
    else if (ctx.memberCount <= 1) body = "Conclua o balanço do mês.";
    return [
      notificacao(ctx, "balanco", {
        title: "Lembrete do balanço",
        body,
        dedupeKey: `balanco:${cycle.cycle.key}`,
      }),
    ];
  },
};
