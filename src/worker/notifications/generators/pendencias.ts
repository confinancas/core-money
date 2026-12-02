// Pendências (TASK-0702): itens na fila Para categorizar. Reaproveita a contagem da própria fila (queueCountsStmt).
import { queueCountsStmt } from "../../categorization/queue-query";
import { type Generator, linhas, notificacao, TODOS_OS_HORARIOS } from "./types";

type Contagem = { todos: number; pix: number; sugeridas_todos: number };

export function corpoDasPendencias(pix: number, sugeridas: number): string {
  const partes: string[] = [];
  if (pix > 0) partes.push(pix === 1 ? "1 é Pix." : `${pix} são Pix.`);
  if (sugeridas > 0) partes.push(`A IA já sugeriu categoria para ${sugeridas}.`);
  return partes.length > 0 ? partes.join(" ") : "Toque para categorizar.";
}

export const pendencias: Generator = {
  kind: "pendencias",
  slots: TODOS_OS_HORARIOS,
  queries: (db, ctx) => [queueCountsStmt(db, ctx.householdId)],
  build(ctx, [resultado]) {
    const c = linhas<Contagem>(resultado)[0];
    if (c === undefined || c.todos <= 0) return [];
    return [
      notificacao(ctx, "pendencias", {
        title: c.todos === 1 ? "1 item para categorizar" : `${c.todos} itens para categorizar`,
        body: corpoDasPendencias(c.pix, c.sugeridas_todos),
        dedupeKey: `pendencias:${ctx.today}:${ctx.slot}`,
      }),
    ];
  },
};
