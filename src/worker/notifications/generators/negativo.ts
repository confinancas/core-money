// Ciclo no negativo (TASK-0702): uma vez por ciclo, quando faturas e contas passam do limite.
import { formatMoney } from "../../../shared/money";
import { type Generator, notificacao, SO_DE_MANHA } from "./types";

export const negativo: Generator = {
  kind: "negativo",
  slots: SO_DE_MANHA,
  queries: () => [],
  needsCycle: () => true,
  build(ctx, _resultados, { cycle }) {
    if (cycle === undefined || cycle.shortfallCents === null || cycle.shortfallCents <= 0) return [];
    return [
      notificacao(ctx, "negativo", {
        title: "Vocês entraram no negativo",
        body: `Faturas e contas deste ciclo passam do limite em ${formatMoney(cycle.shortfallCents)}.`,
        dedupeKey: `negativo:${cycle.cycle.key}`,
      }),
    ];
  },
};
