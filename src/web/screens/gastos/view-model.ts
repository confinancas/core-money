// Textos e filtros da tela Gastos (TASK-0217). Puro: nada de DOM nem de relógio.

import type { Gastos } from "../../../shared/api/reports";
import { formatDayMonth } from "../../../shared/format/dates";

export type Filtros = { tipo: string | null; categoria: string | null; cartao: string | null };

export const CHAVES_DOS_FILTROS = ["tipo", "categoria", "cartao"] as const;

export const filtrosDaBusca = (busca: URLSearchParams): Filtros => ({
  tipo: busca.get("tipo") || null,
  categoria: busca.get("categoria") || null,
  cartao: busca.get("cartao") || null,
});

// A busca com um filtro trocado; o vazio sai da URL.
export function buscaCom(filtros: Filtros, chave: keyof Filtros, valor: string | null): string {
  const busca = new URLSearchParams();
  for (const k of CHAVES_DOS_FILTROS) {
    const v = k === chave ? valor : filtros[k];
    if (v) busca.set(k, v);
  }
  const texto = busca.toString();
  return texto ? `?${texto}` : "";
}

export const temFiltro = (f: Filtros): boolean =>
  f.tipo !== null || f.categoria !== null || f.cartao !== null;

// "11/11 – 10/12"; o ciclo em andamento termina em "hoje".
export const periodoDosGastos = (c: Gastos["cycle"]): string =>
  `${formatDayMonth(c.startsOn)} – ${c.closed ? formatDayMonth(c.endsOn) : "hoje"}`;

// "25/11 · Mercado · Nubank final 2393".
export const detalheDoGasto = (g: Gastos["items"][number]): string =>
  [formatDayMonth(g.localDate), g.categoryName ?? "Sem categoria", g.channel].join(" · ");

export const textoDaQuantidade = (n: number): string => (n === 1 ? "1 gasto" : `${n} gastos`);

export const rotuloDaCategoria = (c: Gastos["options"]["categories"][number]): string =>
  c.parentName ? `${c.parentName} › ${c.name}` : c.name;

// A lista para em 500 linhas; o total e a contagem cobrem o ciclo inteiro.
export const textoDoCorte = (mostrados: number, total: number): string =>
  `Mostrando os ${mostrados} mais recentes de ${total}.`;
