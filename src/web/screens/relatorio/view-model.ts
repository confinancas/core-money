// Textos e cores da tela Relatório mensal (TASK-1001). Puro: nada de DOM nem de relógio.

import type { RelatorioDoCiclo, TipoDoRelatorio } from "../../../shared/api/reports";
import { formatDayMonth, monthNamePt } from "../../../shared/format/dates";
import { formatMoney } from "../../../shared/money";
import { deltaPts, formatPct, formatPts, isOnPlan } from "../../../shared/reports/percent";

type Resposta = RelatorioDoCiclo;

export const COR_AVISO = "#C27400";
export const COR_CINZA = "#66756E";
export const COR_BOA = "#0A7D50";
export const COR_PERDA = "#E5484D";
export const COR_ECONOMIA = "#1E9E63";

const capitalizada = (texto: string): string => texto.charAt(0).toUpperCase() + texto.slice(1);

// "Setembro"; de um ano que não é o atual, "Dezembro de 2025".
export function tituloDoMes(key: string, anoAtual: number): string {
  const mes = capitalizada(monthNamePt(key));
  const ano = Number(key.slice(0, 4));
  return ano === anoAtual ? mes : `${mes} de ${ano}`;
}

export const periodoDoCiclo = (ciclo: Resposta["cycle"]): string =>
  `${formatDayMonth(ciclo.startsOn)} – ${formatDayMonth(ciclo.endsOn)} · fechado em ${formatDayMonth(ciclo.endsOn)}`;

export const textoParaRevisar = (n: number): string =>
  n === 1 ? "1 transação para revisar" : `${n} transações para revisar`;

export const textoVerTodosOsPix = (n: number): string => `Ver todos os ${n} Pix`;

export type TotaisDoModelo = {
  entrou: number;
  gastou: number;
  economizouRotulo: "Economizou" | "Gastou a mais";
  economizou: number;
  economizouCor: string;
  keptUsd: number | null;
};

export function totaisDoModelo(t: Resposta["totals"]): TotaisDoModelo {
  const negativo = t.savedCents < 0;
  return {
    entrou: t.incomeCents,
    gastou: t.spentCents,
    economizouRotulo: negativo ? "Gastou a mais" : "Economizou",
    economizou: Math.abs(t.savedCents),
    economizouCor: negativo ? COR_PERDA : COR_ECONOMIA,
    keptUsd: t.keptUsdCents,
  };
}

export type DiferencaDoTipo = { texto: string; cor: string; negrito: boolean };

// Tipos de gasto e Metas: acima do plano é ruim (laranja, negrito). Investimentos: acima do plano é bom (verde).
export function diferencaDoTipo(
  tipo: TipoDoRelatorio,
  realizedPct: number | null,
  planPct: number,
): DiferencaDoTipo | null {
  if (realizedPct === null) return null;
  const dif = deltaPts(realizedPct, planPct);
  if (isOnPlan(dif)) return { texto: "no plano", cor: COR_CINZA, negrito: false };
  const acima = dif > 0;
  const invest = tipo === "investimentos";
  const texto = `${acima ? "▲" : "▼"} ${formatPts(dif)}`;
  if (invest)
    return acima ? { texto, cor: COR_BOA, negrito: true } : { texto, cor: COR_AVISO, negrito: false };
  return acima ? { texto, cor: COR_AVISO, negrito: true } : { texto, cor: COR_CINZA, negrito: false };
}

export const textoDoPlano = (planPct: number, realizedPct: number | null): string =>
  `Plano ${formatPct(planPct)} · realizado ${realizedPct === null ? "—" : formatPct(realizedPct)}`;

// Contas fixas: "170,00 a mais" / "170,00 a menos" / "como o previsto".
export function diferencaDasContas(
  projectedCents: number,
  actualCents: number,
): { texto: string; cor: string } {
  const dif = actualCents - projectedCents;
  if (dif === 0) return { texto: "como o previsto", cor: COR_CINZA };
  return dif > 0
    ? { texto: `${formatMoney(dif)} a mais`, cor: COR_AVISO }
    : { texto: `${formatMoney(-dif)} a menos`, cor: COR_BOA };
}

// Linha de um Pix da prévia: "25/09 · Mercado" ou "25/09 · Mercado · aceita cartão".
export function detalheDoPix(p: Resposta["topPix"][number]): { texto: string; aceita: boolean } {
  const partes = [formatDayMonth(p.localDate), p.categoryName ?? "Sem categoria"];
  if (p.cardWouldAccept) partes.push("aceita cartão");
  return { texto: partes.join(" · "), aceita: p.cardWouldAccept };
}

// Filha: "Higienópolis · 35% do Mercado".
export const rotuloDaFilha = (nome: string, pct: number, mae: string): string =>
  `${nome} · ${pct}% do ${mae}`;

// "▲ 120,00" (laranja) / "▼ 120,00" (verde) contra o mês anterior; nada quando não mudou.
export function variacaoContraOAnterior(
  atual: number,
  anterior: number,
): { texto: string; cor: string } | null {
  if (atual === anterior) return null;
  return atual > anterior
    ? { texto: `▲ ${formatMoney(atual - anterior)}`, cor: COR_AVISO }
    : { texto: `▼ ${formatMoney(anterior - atual)}`, cor: COR_BOA };
}

// Largura de uma barra do comparativo: proporcional ao maior valor da seção, de 0 a 100.
export const larguraEmPct = (valor: number, maximo: number): number =>
  maximo > 0 && valor > 0 ? Math.min(100, (valor / maximo) * 100) : 0;

// Barra do Planejado × Realizado: 100% = 50% da renda; o traço do plano fica em plano ÷ 50.
export const posicaoDaBarra = (pct: number | null): number =>
  pct === null || pct <= 0 ? 0 : Math.min(pct / 50, 1) * 100;
