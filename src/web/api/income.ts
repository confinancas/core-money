import type { RendaDoCicloResposta } from "../../shared/income";
import type { EntradasDoCiclo } from "../../shared/income-entries";
import { apiEnviar, apiFetch } from "../lib/api";

// Renda do ciclo (TASK-0904): as duas leituras da tela Renda e os recebimentos lançados à mão (TASK-0902). Sem ciclo, é
// o de hoje.

const doCiclo = (ciclo: string | null): string =>
  ciclo === null ? "" : `?cycleKey=${encodeURIComponent(ciclo)}`;

export const fetchCycleIncome = (ciclo: string | null): Promise<RendaDoCicloResposta> =>
  apiFetch<RendaDoCicloResposta>(`/api/cycle/income${doCiclo(ciclo)}`);

export const fetchCycleIncomeEntries = (ciclo: string | null): Promise<EntradasDoCiclo> =>
  apiFetch<EntradasDoCiclo>(`/api/cycle/income/entries${doCiclo(ciclo)}`);

export function confirmManualReceipt(
  fixedIncomeId: string,
  valores: { receivedOn: string; amountCents: number },
): Promise<unknown> {
  return apiEnviar<unknown>(
    `/api/fixed-incomes/${encodeURIComponent(fixedIncomeId)}/receipts`,
    "POST",
    valores,
  );
}

export function undoManualReceipt(fixedIncomeId: string, receiptId: string): Promise<void> {
  return apiFetch<void>(
    `/api/fixed-incomes/${encodeURIComponent(fixedIncomeId)}/receipts/${encodeURIComponent(receiptId)}`,
    { method: "DELETE" },
  );
}
