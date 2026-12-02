// Textos e ordem da tela Contas do mês (TASK-0405). Puro: quem chama passa o "hoje" (todayInSaoPaulo).

import type {
  ContaPaga,
  ContaPendente,
  FaturaPaga,
  FaturaPendente,
  RespostaDasContas,
} from "../../../shared/api/payables";
import { daysBetween } from "../../../shared/cycle";
import { formatDayMonth, monthNamePt } from "../../../shared/format/dates";
import { todayInSaoPaulo } from "../../../shared/sao-paulo-date";

export type Tom = "cinza" | "aviso" | "falta";
export type Pendente = RespostaDasContas["pending"][number];
export type Paga = RespostaDasContas["paid"][number];

const FORMAS = { boleto: "Boleto", pix: "Pix", debito: "Débito automático", cartao: "Cartão" } as const;

export const textoDePendentes = (n: number): string =>
  n === 0 ? "Nada pendente" : n === 1 ? "1 pendente" : `${n} pendentes`;
export const textoDePagas = (pagas: number, total: number): string => `${pagas} de ${total} pagas`;

export const tituloDoCiclo = (key: string, startsOn: string, endsOn: string): string =>
  `Ciclo de ${monthNamePt(key)} · ${formatDayMonth(startsOn)} – ${formatDayMonth(endsOn)}`;

// "Vence 15/10 · em 4 dias" (até 5 dias), "Vence amanhã", "Vence hoje" (aviso), "Venceu em 03/10" (falta), senão "Vence DD/MM".
export function vencimento(dueOn: string | null, hoje: string): { texto: string; tom: Tom } {
  if (dueOn === null) return { texto: "Sem vencimento", tom: "cinza" };
  const dias = daysBetween(hoje, dueOn);
  const dia = formatDayMonth(dueOn);
  if (dias < 0) return { texto: `Venceu em ${dia}`, tom: "falta" };
  if (dias === 0) return { texto: "Vence hoje", tom: "aviso" };
  if (dias === 1) return { texto: "Vence amanhã", tom: "aviso" };
  if (dias <= 5) return { texto: `Vence ${dia} · em ${dias} dias`, tom: "aviso" };
  return { texto: `Vence ${dia}`, tom: "cinza" };
}

export function subtituloDaPendente(item: Pendente, hoje: string): { texto: string; tom: Tom } {
  if (item.kind === "fatura") return vencimento(item.dueOn, hoje);
  if (item.paymentMethod === "cartao") return { texto: "Cartão · entra na fatura", tom: "cinza" };
  const v = vencimento(item.dueOn, hoje);
  const minusculo = v.texto.charAt(0).toLowerCase() + v.texto.slice(1);
  return {
    texto: `${FORMAS[item.paymentMethod]} · ${minusculo}${item.estimated ? " · estimado" : ""}`,
    tom: v.tom,
  };
}

export function subtituloDaPaga(item: Paga): string {
  const dia = formatDayMonth(item.paidOn);
  if (item.kind === "fatura") return `Paga ${dia}`;
  if (item.paymentMethod === "cartao") return `Na fatura · ${dia}`;
  return `Pago ${dia} · ${item.matched ? "conferido no extrato" : "marcada por vocês"}`;
}

type ComVencimento = { dueOn: string | null; id: string };
const porVencimento = (a: ComVencimento, b: ComVencimento): number =>
  a.dueOn === b.dueOn
    ? a.id.localeCompare(b.id)
    : a.dueOn === null
      ? 1
      : b.dueOn === null
        ? -1
        : a.dueOn.localeCompare(b.dueOn);

// Pendentes em duas seções, cada uma por vencimento (sem vencimento por último); a conta no cartão fica por último.
export function secoesDasPendentes(itens: readonly Pendente[]): {
  faturas: FaturaPendente[];
  contas: ContaPendente[];
} {
  const faturas = itens.filter((i): i is FaturaPendente => i.kind === "fatura").sort(porVencimento);
  const contas = itens.filter((i): i is ContaPendente => i.kind === "conta");
  const fora = contas.filter((c) => c.paymentMethod !== "cartao").sort(porVencimento);
  const cartao = contas.filter((c) => c.paymentMethod === "cartao").sort(porVencimento);
  return { faturas, contas: [...fora, ...cartao] };
}

export function secoesDasPagas(itens: readonly Paga[]): { faturas: FaturaPaga[]; contas: ContaPaga[] } {
  const maisRecente = (a: { paidOn: string; id: string }, b: { paidOn: string; id: string }): number =>
    b.paidOn.localeCompare(a.paidOn) || a.id.localeCompare(b.id);
  return {
    faturas: itens.filter((i): i is FaturaPaga => i.kind === "fatura").sort(maisRecente),
    contas: itens.filter((i): i is ContaPaga => i.kind === "conta").sort(maisRecente),
  };
}

// "Falta cobrir" (vermelho) ou, com neededCents ≤ 0, "Sobra" (verde) com o valor absoluto.
export function faltaOuSobra(neededCents: number): { rotulo: string; cents: number; sobra: boolean } {
  return neededCents <= 0
    ? { rotulo: "Sobra", cents: Math.abs(neededCents), sobra: true }
    : { rotulo: "Falta cobrir", cents: neededCents, sobra: false };
}

// "Itaú, Bradesco, Inter e Nubank".
export function listaDeBancos(nomes: readonly string[]): string {
  if (nomes.length <= 1) return nomes.join("");
  return `${nomes.slice(0, -1).join(", ")} e ${nomes[nomes.length - 1]}`;
}

const HORA = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

// "Saldos de hoje às 09:30 · Itaú e Inter somados" ou "Saldos de 08/10 às 09:30 · …".
export function textoDosSaldos(balancesAt: string | null, bancos: readonly string[], hoje: string): string {
  const somados = bancos.length === 0 ? "" : ` · ${listaDeBancos(bancos)} somados`;
  if (balancesAt === null) return bancos.length === 0 ? "Sem saldos conectados" : `Saldos${somados}`;
  const dia = todayInSaoPaulo(new Date(balancesAt));
  const quando = dia === hoje ? "hoje" : formatDayMonth(dia);
  return `Saldos de ${quando} às ${HORA.format(new Date(balancesAt))}${somados}`;
}

// "novembro" para a chave "2026-10".
export function mesSeguinte(key: string): string {
  const [ano, mes] = key.split("-").map(Number) as [number, number];
  return monthNamePt(mes === 12 ? `${ano + 1}-01` : `${ano}-${String(mes + 1).padStart(2, "0")}`);
}
