// Números do resumo do mês (TASK-1002): tudo calculado aqui, a partir do relatório (TASK-1001), e já formatado como
// texto. A IA só copia estes valores; o validador confere que o texto não tem nenhum outro.
import type { RelatorioDoCiclo } from "../../../shared/api/reports";
import { monthNamePt } from "../../../shared/format/dates";
import { formatMoney } from "../../../shared/money";
import { SPEND_TYPES } from "../../../shared/spend-types";

export type NumerosDoResumo = {
  pessoas: number;
  mes: string;
  mesAnterior: string | null;
  entrou: string;
  gastou: string;
  economizou: string;
  // Do código: com saldo negativo, `economizou` é o quanto faltou (valor absoluto) e o rótulo diz "gastou a mais".
  resultado: "economizou" | "gastou a mais";
  guardadoPct: string | null;
  guardadoPctAnterior: string | null;
  variacaoGuardado: string | null;
  direcaoGuardado: "mais" | "menos" | "igual" | null;
  tipos: {
    tipo: string;
    plano: string;
    realizado: string;
    diferenca: string;
    situacao: "acima" | "abaixo" | "no plano";
    valor: string;
    // Só em Investimentos (o que sobrou): "faltou" quando o saldo do ciclo foi negativo.
    resultado: "sobrou" | "faltou" | null;
  }[];
  ficouEmDolar: string | null;
  categorias: {
    nome: string;
    atual: string;
    anterior: string | null;
    variacao: string | null;
    direcao: "subiu" | "caiu" | "igual" | null;
    acimaDaMediaDoAno: boolean;
  }[];
};

const pct = (n: number): string => `${n}%`;
const pontos = (n: number): string => `${n} ${n === 1 ? "ponto" : "pontos"}`;
const guardado = (r: RelatorioDoCiclo): number | null =>
  r.totals.incomeCents > 0 ? Math.round((r.totals.savedCents / r.totals.incomeCents) * 100) : null;
const rotuloDoTipo = (id: string): string => SPEND_TYPES.find((t) => t.id === id)?.label ?? id;
const TOPO_DE_CATEGORIAS = 5;

export function buildSummaryNumbers(
  report: RelatorioDoCiclo,
  prev: RelatorioDoCiclo | null,
  memberCount: number,
): NumerosDoResumo {
  const atual = guardado(report);
  const anterior = prev === null ? null : guardado(prev);
  const variacao = atual !== null && anterior !== null ? atual - anterior : null;

  const tipos = report.spendTypes
    .filter((t) => t.realizedPct !== null)
    .map((t) => {
      const plano = Math.round(t.planPct);
      const realizado = Math.round(t.realizedPct ?? 0);
      const dif = realizado - plano;
      return {
        tipo: rotuloDoTipo(t.type),
        plano: pct(plano),
        realizado: pct(realizado),
        diferenca: pontos(Math.abs(dif)),
        situacao: dif > 0 ? ("acima" as const) : dif < 0 ? ("abaixo" as const) : ("no plano" as const),
        valor: formatMoney(t.amountCents, "none"),
        resultado:
          t.type === "investimentos" ? (t.amountCents < 0 ? ("faltou" as const) : ("sobrou" as const)) : null,
      };
    });

  // As 5 mães com maior variação absoluta contra o anterior; sem ciclo anterior, as 5 com maior gasto.
  const ordenadas = [...report.categories].sort((a, b) =>
    prev === null
      ? b.currentCents - a.currentCents
      : Math.abs(b.currentCents - b.previousCents) - Math.abs(a.currentCents - a.previousCents) ||
        b.currentCents - a.currentCents,
  );
  const categorias = ordenadas.slice(0, TOPO_DE_CATEGORIAS).map((c) => {
    const dif = c.currentCents - c.previousCents;
    return {
      nome: c.name,
      atual: formatMoney(c.currentCents, "none"),
      anterior: prev === null ? null : formatMoney(c.previousCents, "none"),
      variacao: prev === null ? null : formatMoney(Math.abs(dif), "none"),
      direcao:
        prev === null
          ? null
          : dif > 0
            ? ("subiu" as const)
            : dif < 0
              ? ("caiu" as const)
              : ("igual" as const),
      acimaDaMediaDoAno: c.currentCents > c.yearAvgCents,
    };
  });

  return {
    pessoas: memberCount >= 2 ? 2 : 1,
    mes: monthNamePt(report.cycle.key),
    mesAnterior: prev === null ? null : monthNamePt(prev.cycle.key),
    entrou: formatMoney(report.totals.incomeCents, "none"),
    gastou: formatMoney(report.totals.spentCents, "none"),
    economizou: formatMoney(report.totals.savedCents, "none"),
    resultado: report.totals.savedCents < 0 ? "gastou a mais" : "economizou",
    guardadoPct: atual === null ? null : pct(atual),
    guardadoPctAnterior: anterior === null ? null : pct(anterior),
    variacaoGuardado: variacao === null ? null : pontos(Math.abs(variacao)),
    direcaoGuardado: variacao === null ? null : variacao > 0 ? "mais" : variacao < 0 ? "menos" : "igual",
    tipos,
    ficouEmDolar:
      report.totals.keptUsdCents === null ? null : formatMoney(report.totals.keptUsdCents, "none"),
    categorias,
  };
}
