import { chaveVazia } from "../rule-match";
import type { SpendType } from "../spend-types";
import { displayName } from "../transactions/display-name";

// Conta fixa a partir de um pagamento (TASK-0406). Puro: a chave do destinatário vem calculada pelo SQL do servidor.

export type FormaDeNumero = "boleto" | "pix" | "debito" | "cartao";
export type EscopoDaConta = "estabelecimento" | "destinatario";

// Movimentos que uma conta fixa reconhece, por escopo (SCOPE_MOVEMENTS da TASK-0302 não traz o "outro").
export const MOVIMENTOS_DA_CONTA: Readonly<Record<EscopoDaConta, readonly string[]>> = {
  estabelecimento: ["compra", "boleto", "debito", "outro"],
  destinatario: ["pix_enviado", "ted_enviada"],
};

export type PagamentoParaConta = {
  movement: string;
  amountCents: number;
  localDate: string;
  customName: string | null;
  counterpartyName: string | null;
  originalDescription: string;
  establishmentKey: string | null;
  counterpartyKey: string;
  categoryId: string | null;
  spendType: SpendType | null;
};

export function paymentMethodFor(movement: string): FormaDeNumero | null {
  switch (movement) {
    case "compra":
      return "cartao";
    case "boleto":
      return "boleto";
    case "debito":
    case "outro":
      return "debito";
    case "pix_enviado":
    case "ted_enviada":
      return "pix";
    default:
      return null;
  }
}

// A chave nunca vem nula quando o movimento é reconhecido; chave vazia (texto vazio) dá value nulo.
export function matchTargetFor(
  pagamento: Pick<PagamentoParaConta, "movement" | "establishmentKey" | "counterpartyKey">,
): { scope: EscopoDaConta; value: string | null } | null {
  const escopo = (Object.keys(MOVIMENTOS_DA_CONTA) as EscopoDaConta[]).find((e) =>
    MOVIMENTOS_DA_CONTA[e].includes(pagamento.movement),
  );
  if (escopo === undefined) return null;
  const chave = escopo === "estabelecimento" ? pagamento.establishmentKey : pagamento.counterpartyKey;
  return { scope: escopo, value: chaveVazia(chave) ? null : chave };
}

export type ContaDoPagamento = {
  name: string;
  paymentMethod: FormaDeNumero;
  dueDay: number | null;
  amountCents: number;
  categoryId: string | null;
  spendType: SpendType | null;
  remind3Days: boolean;
  matchScope: EscopoDaConta;
  matchValue: string | null;
};

export function billFromTransaction(pagamento: PagamentoParaConta): ContaDoPagamento | null {
  const forma = paymentMethodFor(pagamento.movement);
  const alvo = matchTargetFor(pagamento);
  if (forma === null || alvo === null) return null;
  return {
    name: displayName(pagamento).slice(0, 60),
    paymentMethod: forma,
    dueDay: forma === "cartao" ? null : Number(pagamento.localDate.slice(8, 10)),
    amountCents: Math.abs(pagamento.amountCents),
    categoryId: pagamento.categoryId,
    spendType: pagamento.spendType,
    remind3Days: forma !== "cartao",
    matchScope: alvo.scope,
    matchValue: alvo.value,
  };
}

// O que foi pago no ciclo anterior (projectedCents): soma das transações ligadas e o esperado das ocorrências dadas como
// pagas sem transação.
export type PagoNoCicloAnterior = { linkedCents: number; paidWithoutTransactionCents: number };

// Previsão: o pago no ciclo anterior; sem pagamento, o último valor pago ou a estimativa (amountCents da conta).
export function projectedCents(amountCents: number, anterior: PagoNoCicloAnterior | null): number {
  const pago = anterior === null ? 0 : anterior.linkedCents + anterior.paidWithoutTransactionCents;
  return pago > 0 ? pago : amountCents;
}
