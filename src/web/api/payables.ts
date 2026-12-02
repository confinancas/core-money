import {
  type ContaPaga,
  type RespostaDasContas,
  RespostaDasContasSchema,
  RespostaDoBalancoSchema,
  type ResumoDoDeposito,
  ResumoDoDepositoSchema,
} from "../../shared/api/payables";
import { apiEnviar, apiFetch } from "../lib/api";

// Contas do mês (TASK-0405): as leituras e as ações, conferidas pelo schema compartilhado.

export const fetchPayables = (): Promise<RespostaDasContas> =>
  apiFetch<unknown>("/api/cycle/payables").then((corpo) => RespostaDasContasSchema.parse(corpo));

export const fetchDepositSummary = (): Promise<ResumoDoDeposito> =>
  apiFetch<unknown>("/api/cycle/summary").then((corpo) => ResumoDoDepositoSchema.parse(corpo));

export const closeBalance = (): Promise<string | null> =>
  apiEnviar<unknown>("/api/cycle/balance", "POST", {}).then(
    (corpo) => RespostaDoBalancoSchema.parse(corpo).balanceClosedAt,
  );

export const reopenBalance = (): Promise<unknown> =>
  apiFetch<unknown>("/api/cycle/balance", { method: "DELETE" });

const caminho = (id: string, acao: "paid" | "skip") =>
  `/api/fixed-bill-occurrences/${encodeURIComponent(id)}/${acao}`;

export const markOccurrencePaid = (id: string): Promise<ContaPaga> =>
  apiEnviar<ContaPaga>(caminho(id, "paid"), "POST", {});

export const unmarkOccurrencePaid = (id: string): Promise<unknown> =>
  apiFetch<unknown>(caminho(id, "paid"), { method: "DELETE" });

export const skipOccurrence = (id: string): Promise<unknown> =>
  apiEnviar<unknown>(caminho(id, "skip"), "POST", {});
