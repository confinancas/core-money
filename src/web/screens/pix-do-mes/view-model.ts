// Textos da tela Pix do mês (TASK-1003). Puro: nada de DOM nem de relógio.

import type { PixDoMes } from "../../../shared/api/reports";
import { formatDayMonth, monthNamePt } from "../../../shared/format/dates";

export const tituloDoPix = (key: string): string => `Pix de ${monthNamePt(key)}`;

// "11/09 – 10/10"; o ciclo em andamento termina em "hoje".
export const periodoDoPix = (c: PixDoMes["cycle"]): string =>
  `${formatDayMonth(c.startsOn)} – ${c.closed ? formatDayMonth(c.endsOn) : "hoje"}`;

export const textoForaDosCalculos = (n: number): string => `+${n} fora dos cálculos`;

// "25/09 · Mercado", "25/09 · Sem categoria" ou "25/09 · Mercado · aceita cartão".
export function detalheDaLinha(p: PixDoMes["items"][number]): { texto: string; aceita: boolean } {
  const partes = [formatDayMonth(p.localDate), p.categoryName ?? "Sem categoria"];
  if (p.cardWouldAccept) partes.push("aceita cartão");
  return { texto: partes.join(" · "), aceita: p.cardWouldAccept };
}

// A seta do topo: o ciclo fechado volta ao relatório dele; o atual, ao relatório mais recente.
export const voltarDoPix = (c: PixDoMes["cycle"]): string =>
  c.closed ? `/relatorio/${c.key}` : "/relatorio";
