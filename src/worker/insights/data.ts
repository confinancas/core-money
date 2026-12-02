// Dados do Insight do dia (TASK-0703): só do código, formatados pelo formatador do app. A IA nunca recebe nem escreve
// um algarismo: ela recebe estas chaves e escreve com marcadores ({gasto_ciclo}), que o app troca pelos valores.
import { cycleLabel } from "../../shared/cycle";
import type { CycleSummary } from "../../shared/cycle-summary";
import { formatMoney } from "../../shared/money";

// Limiar proposto na spec; pode ser trocado na validação do produto.
export const ALERTA_RITMO_PCT = 10;

export type DadosDoInsight = { chaves: Record<string, string>; alerta: boolean; pessoas: number };
export type CategoriaDoInsight = { name: string; spentCents: number };

// null: sem ciclo atual ou com limite 0, não há insight no dia.
export function buildInsightData(
  summary: CycleSummary,
  topCategories: readonly CategoriaDoInsight[],
  memberCount: number,
): DadosDoInsight | null {
  const limite = summary.spendLimitCents;
  if (!summary.cycle.isCurrent || limite === null || limite <= 0) return null;

  const delta = summary.pace?.deltaPct ?? null;
  const chaves: Record<string, string> = {
    gasto_ciclo: formatMoney(summary.spentCents),
    limite: formatMoney(limite),
    pct_limite: `${Math.round((summary.spentCents * 100) / limite)}%`,
    restam: formatMoney(summary.remainingCents ?? limite - summary.spentCents),
    dia_ciclo: String(summary.cycle.dayIndex),
    dias_ciclo: String(summary.cycle.totalDays),
    ritmo_pct: `${Math.abs(delta ?? 0)}%`,
    ritmo_sentido: delta === null || delta === 0 ? "igual" : delta > 0 ? "acima" : "abaixo",
    gasto_mesmo_dia_anterior: formatMoney(summary.pace?.prevSameDaySpentCents ?? 0),
    // Negativo vira zero: "dá para gastar −50,00" não faz sentido numa frase.
    pode_gastar_hoje: formatMoney(Math.max(summary.canSpendTodayCents ?? 0, 0)),
    mes_ciclo: cycleLabel(summary.cycle.key).toLowerCase(),
  };
  if (summary.dailyTargetCents !== null) chaves.meta_dia = formatMoney(summary.dailyTargetCents);
  topCategories.slice(0, 3).forEach((c, i) => {
    chaves[`cat${i + 1}_nome`] = c.name;
    chaves[`cat${i + 1}_valor`] = formatMoney(c.spentCents);
  });

  return { chaves, alerta: delta !== null && delta >= ALERTA_RITMO_PCT, pessoas: memberCount >= 2 ? 2 : 1 };
}
