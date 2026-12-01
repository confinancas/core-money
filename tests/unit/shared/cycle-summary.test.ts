import { describe, expect, it } from "vitest";
import { buildCycleSummary, type EntradaDoResumo } from "../../../src/shared/cycle-summary";

// Números do protótipo (TASK-0804): ciclo 2026-10 (11/10 a 10/11, 31 dias), anterior 2026-09 (11/09 a 10/10).
const CICLO = { key: "2026-10", startsOn: "2026-10-11", endsOn: "2026-11-10" };
const ANTERIOR = { key: "2026-09", startsOn: "2026-09-11", endsOn: "2026-10-10" };
const DIA_1 = "2026-10-11";

const entrada = (mudancas: Partial<EntradaDoResumo> = {}): EntradaDoResumo => ({
  cycle: CICLO,
  prevCycle: ANTERIOR,
  provisional: false,
  snapshot: {
    prevIncomeCents: 1656870,
    limitPct: 65,
    spendLimitCents: 1076966,
    recurringCents: 524000,
    dailyTargetCents: 17838,
    targetComputedOn: DIA_1,
  },
  spentCents: 641000,
  spentToDateCents: 641000,
  prevSameDaySpentCents: 500000,
  recurringPendingCents: 40980,
  pendingCents: 238980,
  banks: [
    { name: "[TEST] Itaú", balanceCents: 100000, overdraftCents: 0, balanceAt: "2026-10-11T08:00:00.000Z" },
    {
      name: "[TEST] Inter",
      balanceCents: 12000,
      overdraftCents: 57000,
      balanceAt: "2026-10-11T09:12:00.000Z",
    },
  ],
  balanceClosedAt: null,
  ...mudancas,
});

describe("buildCycleSummary", () => {
  it("cenário 1: o exemplo do protótipo, campo a campo", () => {
    expect(buildCycleSummary(entrada(), DIA_1)).toEqual({
      today: DIA_1,
      cycle: {
        key: "2026-10",
        label: "Outubro",
        startsOn: "2026-10-11",
        endsOn: "2026-11-10",
        dayIndex: 1,
        totalDays: 31,
        daysLeft: 31,
        isCurrent: true,
      },
      provisional: false,
      prevCycleKey: "2026-09",
      prevIncomeCents: 1656870,
      limitPct: 65,
      spendLimitCents: 1076966,
      spentCents: 641000,
      spentPct: 60,
      remainingCents: 435966,
      pace: {
        prevCycleKey: "2026-09",
        prevSameDayDate: "2026-09-11",
        spentToDateCents: 641000,
        prevSameDaySpentCents: 500000,
        deltaPct: 28,
      },
      dailyTargetCents: 17838,
      targetComputedOn: DIA_1,
      canSpendTodayCents: 12741,
      canSpendDiffCents: -5097,
      shortfallCents: 0,
      recurring: { totalCents: 524000, pendingCents: 40980 },
      deposit: {
        pendingCents: 238980,
        balanceCents: 112000,
        overdraftCents: 57000,
        neededCents: 183980,
        balancesAt: "2026-10-11T09:12:00.000Z",
        balanceBanks: ["[TEST] Itaú", "[TEST] Inter"],
        balanceClosedAt: null,
      },
    });
  });

  it("cenário 5: no último dia, daysLeft é 1 e o pode gastar é limite − gasto − pendentes", () => {
    const resumo = buildCycleSummary(entrada(), "2026-11-10");
    expect(resumo.cycle).toMatchObject({ dayIndex: 31, daysLeft: 1 });
    expect(resumo.canSpendTodayCents).toBe(1076966 - 641000 - 40980);
  });

  it("cenário 6: acima do limite, pode gastar e sobra ficam negativos", () => {
    const resumo = buildCycleSummary(entrada({ spentCents: 1200000 }), "2026-10-20");
    expect(resumo.canSpendTodayCents).toBeLessThan(0);
    expect(resumo.remainingCents).toBe(1076966 - 1200000);
    expect(resumo.spentPct).toBe(111);
  });

  it("cenário 7: sem gasto no dia 1, o pode gastar do dia 2 é maior (a sobra divide por 30)", () => {
    const sem = entrada({ spentCents: 0, spentToDateCents: 0 });
    const dia1 = buildCycleSummary(sem, "2026-10-11").canSpendTodayCents as number;
    const dia2 = buildCycleSummary(sem, "2026-10-12").canSpendTodayCents as number;
    expect(dia2).toBeGreaterThan(dia1);
  });

  it("cenário 8: sem renda anterior, limite e derivados nulos; gasto e depósito calculados", () => {
    const resumo = buildCycleSummary(
      entrada({
        snapshot: {
          prevIncomeCents: 0,
          limitPct: 65,
          spendLimitCents: null,
          recurringCents: 524000,
          dailyTargetCents: null,
          targetComputedOn: DIA_1,
        },
      }),
      DIA_1,
    );
    expect(resumo).toMatchObject({
      spendLimitCents: null,
      spentPct: null,
      canSpendTodayCents: null,
      canSpendDiffCents: null,
      remainingCents: null,
      shortfallCents: null,
      spentCents: 641000,
    });
    expect(resumo.deposit?.neededCents).toBe(183980);
  });

  it("limite zero (percentuais zerados) não divide por zero", () => {
    const resumo = buildCycleSummary(
      entrada({ snapshot: { ...entrada().snapshot, spendLimitCents: 0, dailyTargetCents: 0 } }),
      DIA_1,
    );
    expect(resumo.spentPct).toBeNull();
    expect(resumo.remainingCents).toBe(-641000);
  });

  it("cenário 9: sem gasto no anterior (ou sem anterior), deltaPct é nulo", () => {
    expect(buildCycleSummary(entrada({ prevSameDaySpentCents: 0 }), DIA_1).pace?.deltaPct).toBeNull();
    const sem = buildCycleSummary(entrada({ prevCycle: null, prevSameDaySpentCents: 0 }), DIA_1);
    expect(sem.pace).toMatchObject({ prevCycleKey: null, prevSameDayDate: null, deltaPct: null });
    expect(sem.prevCycleKey).toBeNull();
  });

  it("U4: com o gasto do mesmo dia do ciclo anterior negativo (estornos maiores que as compras), deltaPct é nulo", () => {
    const r = buildCycleSummary(entrada({ prevSameDaySpentCents: -500, spentToDateCents: 1000 }), DIA_1);
    expect(r.pace).toMatchObject({ prevSameDaySpentCents: -500, deltaPct: null });
  });

  it("cenário 10: dia 31 contra um anterior de 28 dias cai no último dia do anterior", () => {
    const curto = { key: "2026-09", startsOn: "2026-09-11", endsOn: "2026-10-08" };
    const resumo = buildCycleSummary(entrada({ prevCycle: curto }), "2026-11-10");
    expect(resumo.pace?.prevSameDayDate).toBe("2026-10-08");
  });

  it("cenário 11: com saldo maior que as pendentes, neededCents é negativo (sem corte em zero)", () => {
    const resumo = buildCycleSummary(entrada({ pendingCents: 50000 }), DIA_1);
    expect(resumo.deposit?.neededCents).toBe(50000 - 112000 + 57000);
    expect(resumo.deposit?.neededCents).toBeLessThan(0);
  });

  it("cenário 12: cheque especial entra em overdraftCents, e o saldo já vem sem o negativo", () => {
    const resumo = buildCycleSummary(
      entrada({ banks: [{ name: "[TEST] Inter", balanceCents: 0, overdraftCents: 57000, balanceAt: "x" }] }),
      DIA_1,
    );
    expect(resumo.deposit).toMatchObject({ balanceCents: 0, overdraftCents: 57000, balancesAt: "x" });
  });

  it("sem contas correntes, balancesAt é nulo e a lista de bancos, vazia", () => {
    const resumo = buildCycleSummary(entrada({ banks: [] }), DIA_1);
    expect(resumo.deposit).toMatchObject({ balancesAt: null, balanceBanks: [], balanceCents: 0 });
  });

  it("cenário 16: ciclo passado tem daysLeft 0 e pace, pode gastar, falta e depósito nulos", () => {
    const resumo = buildCycleSummary(entrada({ cycle: ANTERIOR, prevCycle: null }), "2026-10-11");
    expect(resumo.cycle).toMatchObject({ isCurrent: false, daysLeft: 0, dayIndex: 30, totalDays: 30 });
    expect(resumo).toMatchObject({
      pace: null,
      canSpendTodayCents: null,
      canSpendDiffCents: null,
      shortfallCents: null,
      deposit: null,
      spentCents: 641000,
      spendLimitCents: 1076966,
    });
  });

  it("cenário 19: no negativo com o anel abaixo de 100%", () => {
    const base = {
      spentCents: 500000,
      snapshot: { ...entrada().snapshot, spendLimitCents: 1000000 },
    };
    const no = buildCycleSummary(entrada({ ...base, recurringPendingCents: 620000 }), DIA_1);
    expect(no.spentPct).toBe(50);
    expect(no.shortfallCents).toBe(120000);
    const ok = buildCycleSummary(entrada({ ...base, recurringPendingCents: 400000 }), DIA_1);
    expect(ok.shortfallCents).toBe(0);
  });

  it("repassa provisional, balanceClosedAt e o recurring.totalCents nulo", () => {
    const resumo = buildCycleSummary(
      entrada({
        provisional: true,
        balanceClosedAt: "2026-10-11T10:00:00.000Z",
        snapshot: { ...entrada().snapshot, recurringCents: null },
      }),
      DIA_1,
    );
    expect(resumo.provisional).toBe(true);
    expect(resumo.deposit?.balanceClosedAt).toBe("2026-10-11T10:00:00.000Z");
    expect(resumo.recurring.totalCents).toBeNull();
  });
});
