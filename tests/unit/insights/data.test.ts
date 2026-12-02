import { describe, expect, it } from "vitest";
import type { CycleSummary } from "../../../src/shared/cycle-summary";
import { ALERTA_RITMO_PCT, buildInsightData } from "../../../src/worker/insights/data";

const resumo = (over: Partial<CycleSummary> = {}, deltaPct: number | null = 5): CycleSummary =>
  ({
    cycle: { key: "2026-10", dayIndex: 12, totalDays: 31, isCurrent: true },
    spendLimitCents: 1_000_000,
    spentCents: 641_000,
    remainingCents: 359_000,
    dailyTargetCents: 30_000,
    canSpendTodayCents: 20_000,
    pace: { prevSameDaySpentCents: 500_000, deltaPct },
    ...over,
  }) as unknown as CycleSummary;

describe("buildInsightData", () => {
  it("formata as chaves com o formatador do app", () => {
    const d = buildInsightData(resumo(), [{ name: "[TEST] Mercado", spentCents: 123_456 }], 2);
    expect(d?.chaves).toMatchObject({
      gasto_ciclo: "6.410,00",
      limite: "10.000,00",
      pct_limite: "64%",
      restam: "3.590,00",
      dia_ciclo: "12",
      dias_ciclo: "31",
      mes_ciclo: "outubro",
      meta_dia: "300,00",
      pode_gastar_hoje: "200,00",
      cat1_nome: "[TEST] Mercado",
      cat1_valor: "1.234,56",
    });
    expect(d?.chaves.cat2_nome).toBeUndefined();
    expect(d?.pessoas).toBe(2);
  });

  it("sentido do ritmo e alerta no limiar", () => {
    const sentido = (p: number | null) => buildInsightData(resumo({}, p), [], 1);
    expect(sentido(28)?.chaves).toMatchObject({ ritmo_pct: "28%", ritmo_sentido: "acima" });
    expect(sentido(-7)?.chaves).toMatchObject({ ritmo_pct: "7%", ritmo_sentido: "abaixo" });
    expect(sentido(0)?.chaves.ritmo_sentido).toBe("igual");
    expect(sentido(null)?.alerta).toBe(false);
    expect(sentido(ALERTA_RITMO_PCT - 1)?.alerta).toBe(false);
    expect(sentido(ALERTA_RITMO_PCT)?.alerta).toBe(true);
  });

  it("limite 0 ou ausente e ciclo que não é o de hoje: sem insight", () => {
    expect(buildInsightData(resumo({ spendLimitCents: 0 }), [], 1)).toBeNull();
    expect(buildInsightData(resumo({ spendLimitCents: null }), [], 1)).toBeNull();
    expect(
      buildInsightData(resumo({ cycle: { isCurrent: false } as CycleSummary["cycle"] }), [], 1),
    ).toBeNull();
  });

  it("pode gastar hoje negativo vira zero", () => {
    expect(buildInsightData(resumo({ canSpendTodayCents: -500 }), [], 1)?.chaves.pode_gastar_hoje).toBe(
      "0,00",
    );
  });
});
