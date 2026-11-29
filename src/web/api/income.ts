import type { RendaDoCicloResposta } from "../../shared/income";
import type { EntradasDoCiclo } from "../../shared/income-entries";
import { apiEnviar, apiFetch } from "../lib/api";

// Renda do ciclo (TASK-0904): as duas leituras da tela Renda e os recebimentos lançados à mão (TASK-0902).

export const fetchCycleIncome = (): Promise<RendaDoCicloResposta> =>
  apiFetch<RendaDoCicloResposta>("/api/cycle/income");

export const fetchCycleIncomeEntries = (): Promise<EntradasDoCiclo> =>
  apiFetch<EntradasDoCiclo>("/api/cycle/income/entries");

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
