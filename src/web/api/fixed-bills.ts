import {
  type ContaFixa,
  type CorpoDaConta,
  RespostaDaContaSchema,
  RespostaDaListaSchema,
  type RespostaDaMarca,
  RespostaDaMarcaSchema,
  type RespostaDosPagamentos,
  RespostaDosPagamentosSchema,
} from "../../shared/api/fixed-bills";
import { apiEnviar, apiFetch } from "../lib/api";

// Contas fixas (TASK-0406): as rotas da API, conferidas pelo schema compartilhado.

export const fetchFixedBills = (): Promise<ContaFixa[]> =>
  apiFetch<unknown>("/api/fixed-bills").then((corpo) => RespostaDaListaSchema.parse(corpo).fixedBills);

export const fetchFixedBill = (id: string): Promise<ContaFixa> =>
  apiFetch<unknown>(`/api/fixed-bills/${encodeURIComponent(id)}`).then(
    (corpo) => RespostaDaContaSchema.parse(corpo).fixedBill,
  );

export const createFixedBill = (corpo: CorpoDaConta): Promise<unknown> =>
  apiEnviar<unknown>("/api/fixed-bills", "POST", corpo);

export const updateFixedBill = (id: string, corpo: CorpoDaConta): Promise<unknown> =>
  apiFetch<unknown>(`/api/fixed-bills/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(corpo),
  });

export const archiveFixedBill = (id: string): Promise<unknown> =>
  apiFetch<unknown>(`/api/fixed-bills/${encodeURIComponent(id)}`, { method: "DELETE" });

// Liga ("nova" ou o id de uma conta) ou desliga (null, com o escopo) o pagamento.
export function setTransactionFixedBill(
  transacaoId: string,
  fixedBillId: string | null,
  scope?: "transacao" | "conta",
): Promise<RespostaDaMarca> {
  return apiEnviar<unknown>(`/api/transactions/${encodeURIComponent(transacaoId)}/fixed-bill`, "PUT", {
    fixedBillId,
    ...(scope === undefined ? {} : { scope }),
  }).then((corpo) => RespostaDaMarcaSchema.parse(corpo));
}

export function fetchCyclePayments(
  ciclo: "atual" | "anterior",
  cursor: string | null,
): Promise<RespostaDosPagamentos> {
  const busca = new URLSearchParams({ ciclo, ...(cursor === null ? {} : { cursor }) });
  return apiFetch<unknown>(`/api/cycle/payments?${busca.toString()}`).then((corpo) =>
    RespostaDosPagamentosSchema.parse(corpo),
  );
}
