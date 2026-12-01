import { saoPauloHour } from "../../shared/sao-paulo-date";
import { INICIO_DO_DIA_EM_SAO_PAULO } from "../sync/regras";

// A fotografia do ciclo só é gravada depois da atualização do dia (TASK-0803), para a renda que caiu no fim do ciclo
// anterior entrar no limite. Pura: as execuções e a hora chegam prontas.
export type ExecucaoDeBanco = { bankItemId: string; startedAt: string; finishedAt: string | null };

export function isSnapshotReady(entrada: {
  bancosAtivos: readonly string[];
  execucoes: readonly ExecucaoDeBanco[];
  startsOn: string;
  dayIndex: number;
  now: Date | string;
}): boolean {
  // (c) a partir do 2º dia, grava sempre.
  if (entrada.dayIndex >= 2) return true;
  // (b) passou do meio-dia de São Paulo do 1º dia.
  if (saoPauloHour(entrada.now) >= 12) return true;
  // (a) todo banco ativo tem uma execução terminada (qualquer espécie) iniciada a partir do início do ciclo.
  const inicio = INICIO_DO_DIA_EM_SAO_PAULO(entrada.startsOn);
  return entrada.bancosAtivos.every((banco) =>
    entrada.execucoes.some((e) => e.bankItemId === banco && e.finishedAt !== null && e.startedAt >= inicio),
  );
}
