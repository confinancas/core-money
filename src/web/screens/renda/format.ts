import { INCOME_CANDIDATE_MOVEMENTS } from "../../../shared/categorization";
import { formatDayMonth, monthNamePt } from "../../../shared/format/dates";
import { INCOME_SUBTYPE_LABELS, type ReciboDaRenda, type RendaDoCiclo } from "../../../shared/income";
import {
  type EntradaDaRenda,
  type EntradaPendente,
  SUBTIPO_EXTRA_DO_SALARIO,
} from "../../../shared/income-entries";

// Textos e contas de apresentação da tela Renda (TASK-0904). Puros, para os testes de unidade. Nenhuma soma de dinheiro
// aqui: os valores vêm do servidor.

export const rotuloDoCiclo = (cycleKey: string, startsOn: string, endsOn: string): string =>
  `Ciclo de ${monthNamePt(cycleKey)} · ${formatDayMonth(startsOn)} – ${formatDayMonth(endsOn)}`;

export type OpcaoDoAtalho = "salario" | "variavel" | "reembolso";

// Atalho para o Pix recebido, com a opção marcada. O voltar é o do histórico, que guarda o ciclo aberto na Renda.
export const caminhoDoPix = (transactionId: string, opcao?: OpcaoDoAtalho): string =>
  `/pix-recebido/${encodeURIComponent(transactionId)}${opcao ? `?opcao=${opcao}` : ""}`;

// Larguras da barra em porcentagem inteira, pelo maior resto, somando 100. Total zero: tudo zero (barra vazia).
export function proporcoesDaBarra(...cents: number[]): number[] {
  const valores = cents.map((valor) => Math.max(0, valor));
  const total = valores.reduce((soma, valor) => soma + valor, 0);
  if (total === 0) return valores;
  const trechos = valores.map((valor, indice) => {
    const exato = (valor * 100) / total;
    return { indice, valor, inteiro: Math.floor(exato), resto: exato - Math.floor(exato) };
  });
  let faltam = 100 - trechos.reduce((soma, trecho) => soma + trecho.inteiro, 0);
  for (const trecho of [...trechos].sort((a, b) => b.resto - a.resto || a.indice - b.indice)) {
    if (faltam <= 0) break;
    if (trecho.valor > 0) {
      trecho.inteiro += 1;
      faltam -= 1;
    }
  }
  return trechos.map((trecho) => trecho.inteiro);
}

const SUBTIPOS: Record<string, string> = {
  ...INCOME_SUBTYPE_LABELS,
  [SUBTIPO_EXTRA_DO_SALARIO]: "Extra do salário",
};

export function tituloDaEntrada(
  entrada: Pick<EntradaDaRenda, "customName" | "counterpartyName" | "movement" | "originalDescription">,
): string {
  if (entrada.customName) return entrada.customName;
  if (
    entrada.counterpartyName &&
    (entrada.movement === "pix_recebido" || entrada.movement === "ted_recebida")
  ) {
    return `${entrada.movement === "pix_recebido" ? "Pix" : "TED"} de ${entrada.counterpartyName}`;
  }
  if (entrada.movement === "rendimento") return "Rendimento";
  return entrada.originalDescription;
}

export const etiquetaDoSubtipo = (
  entrada: Pick<EntradaDaRenda, "incomeSubtype" | "movement">,
): string | null =>
  entrada.incomeSubtype
    ? (SUBTIPOS[entrada.incomeSubtype] ?? "Outro")
    : entrada.movement === "rendimento"
      ? "Rendimento"
      : null;

export const linhaDaEntrada = (entrada: Pick<EntradaDaRenda, "localDate" | "institutionName">): string =>
  entrada.institutionName
    ? `${formatDayMonth(entrada.localDate)} · ${entrada.institutionName}`
    : formatDayMonth(entrada.localDate);

export const levaAoPix = (movement: string): boolean =>
  (INCOME_CANDIDATE_MOVEMENTS as readonly string[]).includes(movement);

export const tituloDoPendente = (movement: string): string =>
  movement === "pix_recebido"
    ? "Pix recebido"
    : movement === "ted_recebida"
      ? "TED recebida"
      : "Entrada recebida";

export function linhaDoPendente(
  p: Pick<EntradaPendente, "localDate" | "counterpartyName" | "institutionName">,
): string {
  return [
    formatDayMonth(p.localDate),
    p.counterpartyName ? `de ${p.counterpartyName}` : null,
    p.institutionName,
  ]
    .filter((parte): parte is string => parte !== null)
    .join(" · ");
}

export type ParteDaRenda = {
  receiptId: string;
  title: string;
  line: string;
  // Transação ligada: a linha leva ao Pix recebido. Manual: tem "Desfazer".
  transactionId: string | null;
  manual: boolean;
  // O valor que o servidor guardou no recebimento; nada é somado aqui.
  amountCents: number;
  extraCents: number;
};

type RendaParaTexto = Pick<RendaDoCiclo, "name" | "statementText">;

export function parteDaRenda(recibo: ReciboDaRenda, renda: RendaParaTexto): ParteDaRenda {
  const dia = formatDayMonth(recibo.receivedOn);
  const base = {
    receiptId: recibo.id,
    transactionId: recibo.transactionId,
    manual: recibo.manual,
    amountCents: recibo.amountCents,
    extraCents: recibo.extraCents,
  };
  if (recibo.manual) {
    return {
      ...base,
      title: recibo.amountCents === 0 ? "Ficou tudo em dólar" : "Lançado à mão",
      line: `${dia} · confirmado à mão`,
    };
  }
  if (recibo.cardInstitution) {
    return { ...base, title: "Pix de terceiros", line: `${dia} · pagou a fatura ${recibo.cardInstitution}` };
  }
  if (recibo.confirmedBy === "extrato" || recibo.movement === "outro") {
    return {
      ...base,
      title: recibo.customName ?? recibo.originalDescription ?? renda.statementText ?? renda.name,
      line: `${dia} · entrou na conta`,
    };
  }
  return {
    ...base,
    title:
      recibo.customName ?? (recibo.counterpartyName ? `Pix de ${recibo.counterpartyName}` : "Pix recebido"),
    line: `${dia} · Pix recebido`,
  };
}

export const mostraPartes = (renda: Pick<RendaDoCiclo, "currency" | "arrival">): boolean =>
  renda.currency === "USD" || renda.arrival !== "manual";

const AINDA_NAO_CAIU = (dia: number): string => `Ainda não caiu neste ciclo · costuma cair dia ${dia}`;

// Linha de apoio do cartão: a cotação (dólar) ou como o dinheiro chegou (real).
export function subtituloDoCartao(renda: RendaDoCiclo): string {
  if (renda.currency === "USD") {
    if (renda.fx)
      return `Cotação de referência: ${renda.fx.rate} em ${formatDayMonth(renda.fx.date)}, dia em que caiu`;
    return renda.received
      ? "Cotação de referência: aguardando a do dia em que caiu"
      : AINDA_NAO_CAIU(renda.usualDay);
  }
  const primeiro = renda.receipts[0];
  if (!renda.received || !primeiro) return AINDA_NAO_CAIU(renda.usualDay);
  const dia = formatDayMonth(primeiro.receivedOn);
  if (renda.arrival === "auto") return `Automático pelo Open Finance · ${dia}`;
  if (renda.arrival === "manual") return `Confirmado à mão · ${dia}`;
  return `Em partes · ${dia}`;
}

// O recebimento manual que o "Desfazer" do subtítulo apaga (renda em real, manual).
export const reciboDesfazivel = (renda: RendaDoCiclo): ReciboDaRenda | null =>
  renda.currency === "BRL" && renda.arrival === "manual"
    ? (renda.receipts.find((r) => r.manual) ?? null)
    : null;

export const podeConfirmar = (renda: RendaDoCiclo): boolean => renda.arrival === "manual" && !renda.received;

export const podeFicarTudoEmDolar = (renda: RendaDoCiclo): boolean =>
  renda.currency === "USD" && renda.arrival !== "manual" && !renda.received && renda.keptUsdIsInvestment;

// As despesas pagas direto dele são mais do que o salário deixou em dólar no ciclo (TASK-0223).
export const passouDoQueFicou = (renda: RendaDoCiclo): boolean =>
  renda.expectedBrlCents !== null &&
  renda.paidCents > Math.max(0, renda.expectedBrlCents - renda.broughtCents);

export const mostraFicouEmDolar = (renda: RendaDoCiclo): boolean =>
  renda.currency === "USD" && renda.received && renda.fx !== null && renda.keptUsdIsInvestment;
