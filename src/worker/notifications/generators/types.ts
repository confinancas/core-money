// Contrato dos geradores de notificação (TASK-0702). Cada gerador diz o que consulta (entra no lote de leitura do lar) e,
// com as linhas trazidas, monta as notificações em JavaScript. Nada aqui lê o banco nem o relógio.

import type { CycleSummary } from "../../../shared/cycle-summary";
import type { NotificationKind } from "../../../shared/notifications/kinds";
import { NOTIFICATION_CATALOG } from "../../../shared/notifications/kinds";
import type { Slot } from "../../../shared/notifications/slot";
import type { Db } from "../../db/client";
import type { NovaNotificacao } from "../insert";

export type { Slot };

export type GeneratorCtx = {
  householdId: string;
  /** AAAA-MM-DD, de São Paulo. */
  today: string;
  nowIso: string;
  slot: Slot;
  memberCount: number;
};

export type NotificationRow = NovaNotificacao;

/** O ciclo de hoje, como a linha de `cycles` que o lote de leitura traz. */
export type CicloDeHoje = { key: string; ends_on: string; balance_closed_at: string | null };

export type Generator = {
  kind: NotificationKind;
  slots: Slot[];
  queries(db: Db, ctx: GeneratorCtx): D1PreparedStatement[];
  /** true: o resumo do ciclo (TASK-0804) é lido antes do `build`. Ausente: não precisa. */
  needsCycle?(ctx: GeneratorCtx, results: D1Result[], ciclo: CicloDeHoje | null): boolean;
  build(ctx: GeneratorCtx, results: D1Result[], extra: { cycle?: CycleSummary }): NotificationRow[];
};

export const TODOS_OS_HORARIOS: Slot[] = ["manha", "meio_dia", "noite"];
export const SO_DE_MANHA: Slot[] = ["manha"];

export const linhas = <T>(r: D1Result<unknown> | undefined): T[] => (r?.results ?? []) as T[];

/** dd/mm de uma data AAAA-MM-DD (ou de um instante que comece por ela). */
export function ddmm(data: string): string {
  return `${data.slice(8, 10)}/${data.slice(5, 7)}`;
}

/** "em 3 dias", "amanhã" ou "hoje", para "vence ..." nos títulos. */
export function quandoVence(dias: number): string {
  if (dias <= 0) return "hoje";
  if (dias === 1) return "amanhã";
  return `em ${dias} dias`;
}

/** Link do catálogo com o campo (":bankItemId" etc.) trocado pelo id do objeto. */
export function linkDoTipo(kind: NotificationKind, campo?: string, id?: string): string {
  const link = NOTIFICATION_CATALOG[kind].link;
  return campo === undefined || id === undefined ? link : link.replace(campo, encodeURIComponent(id));
}

export function notificacao(
  ctx: GeneratorCtx,
  kind: NotificationKind,
  campos: { title: string; body: string; dedupeKey: string; link?: string },
): NotificationRow {
  return {
    householdId: ctx.householdId,
    kind,
    title: campos.title,
    body: campos.body,
    link: campos.link ?? linkDoTipo(kind),
    dedupeKey: campos.dedupeKey,
    createdAt: ctx.nowIso,
  };
}
