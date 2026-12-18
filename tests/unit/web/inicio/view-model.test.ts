import { describe, expect, it } from "vitest";
import type { RespostaDoInicio } from "../../../../src/shared/api/home";
import type { CycleSummary } from "../../../../src/shared/cycle-summary";
import type { RespostaDaFila } from "../../../../src/web/api/categorization";
import {
  buildHomeViewModel,
  pilulaDeRitmo,
  textoDeAtualizacao,
  textoDeRestantes,
} from "../../../../src/web/screens/inicio/view-model";

// Início (TASK-0401): textos e estados. Ciclo 11/10 a 10/11, hoje 11/10/2026 (domingo), dados [TEST].

const resumo = (mudancas: Partial<CycleSummary> = {}): CycleSummary => ({
  today: "2026-10-11",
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
  prevIncomeCents: 1_656_870,
  limitPct: 65,
  spendLimitCents: 1_076_966,
  spentCents: 641_000,
  spentPct: 60,
  remainingCents: 435_966,
  pace: {
    prevCycleKey: "2026-09",
    prevSameDayDate: "2026-09-11",
    spentToDateCents: 641_000,
    prevSameDaySpentCents: 500_000,
    deltaPct: 28,
  },
  dailyTargetCents: 17_838,
  targetComputedOn: "2026-10-11",
  canSpendTodayCents: 12_741,
  canSpendDiffCents: -5_097,
  shortfallCents: 0,
  recurring: { totalCents: 0, pendingCents: 0 },
  deposit: {
    pendingCents: 0,
    balanceCents: 0,
    overdraftCents: 0,
    neededCents: 30_000,
    balancesAt: null,
    balanceBanks: [],
    balanceClosedAt: null,
  },
  ...mudancas,
});

const inicio = (mudancas: Partial<RespostaDoInicio> = {}): RespostaDoInicio => ({
  hasBanks: true,
  limitSplit: { fixos: 35, conforto: 10, educacao: 5, extras: 5, prazeres: 10 },
  closings: [],
  categories: [],
  insight: null,
  lastSync: null,
  failedBanks: [],
  nextCycle: { key: "2026-11", startsOn: "2026-11-11", endsOn: "2026-12-10", committedCents: 0 },
  accounts: [],
  ...mudancas,
});

const fila = (todos: number, pix: number, n = 0): RespostaDaFila => ({
  counts: { todos, pix, cartao: 0, entradas: 0 },
  suggested: { todos: 0, pix: 0, cartao: 0, entradas: 0 },
  items: Array.from({ length: n }, (_, i) => ({
    transactionId: `t${i}`,
    kind: "pix" as const,
    movement: "pix_enviado",
    title: `[TEST] Pix ${i}`,
    localDate: "2026-10-11",
    institutionName: "Inter",
    amountCents: -12_345,
    suggestion: null,
    detailPath: `/pix/t${i}`,
  })),
  nextCursor: null,
  hoje: "2026-10-11",
});

describe("buildHomeViewModel", () => {
  it("cenário 1: dia 1 do ciclo", () => {
    const m = buildHomeViewModel(resumo(), inicio(), null);
    expect(m.eyebrow).toBe("Domingo, 11/10 · dia 1 de 31");
    expect(m.titulo).toBe("Outubro");
    expect(m.anel.limite).toBe("de 10.769,66 · 60%");
    expect(m.anel.preenchimento).toBe(60);
    expect(m.ritmo.pilula?.texto).toBe("+28%");
    expect(m.ritmo.texto).toBe("vs. 5.000,00 no dia 1 de setembro · ciclo 11/10 – 10/11");
    expect(m.metas.diferenca).toEqual({ texto: "−50,97", cor: "#C27400" });
    expect(m.metas.meta).toBe("178,38");
    expect(m.metas.podeGastar).toBe("127,41");
    expect(m.fechamentos).toBeNull();
    expect(textoDeRestantes("2026-10-11", "2026-11-10")).toBe("30 dias restantes");
    expect(m.limite.texto).toContain("65% do salário de vocês");
    expect(m.limite.texto).toContain("até 10/11");
  });

  it("cenário 6: primeiro ciclo, sem limite", () => {
    const m = buildHomeViewModel(
      resumo({
        prevCycleKey: null,
        prevIncomeCents: null,
        spendLimitCents: null,
        spentPct: null,
        pace: {
          prevCycleKey: null,
          prevSameDayDate: null,
          spentToDateCents: 0,
          prevSameDaySpentCents: 0,
          deltaPct: null,
        },
        dailyTargetCents: null,
        canSpendTodayCents: null,
        canSpendDiffCents: null,
        shortfallCents: null,
      }),
      inicio(),
      null,
    );
    expect(m.ritmo).toEqual({
      pilula: null,
      texto: "Primeiro ciclo, ainda sem comparação · ciclo 11/10 – 10/11",
    });
    expect(m.anel).toMatchObject({ limite: "Sem limite neste ciclo", preenchimento: 0, estourou: false });
    expect(m.metas).toMatchObject({ meta: "—", podeGastar: "—", diferenca: null });
    expect(m.limite.texto).toBe(
      "Ainda sem salário nos ciclos anteriores: o limite sai dele. Cadastre em Renda › Renda fixa.",
    );
    expect(m.renda.valor).toBeNull();
  });

  it("cenário 7: estouro enche o arco e diz 112%", () => {
    const m = buildHomeViewModel(resumo({ spentPct: 112, spentCents: 1_206_200 }), inicio(), null);
    expect(m.anel).toMatchObject({ preenchimento: 100, estourou: true });
    expect(m.anel.limite).toContain("112%");
  });

  it("cenário 8: sobra, falta e balanço concluído", () => {
    const dep = (mudancas: object) =>
      ({ ...(resumo().deposit as object), ...mudancas }) as CycleSummary["deposit"];
    expect(
      buildHomeViewModel(resumo({ deposit: dep({ neededCents: -20_000 }) }), inicio(), null).deposito,
    ).toEqual({ tipo: "sobra", titulo: "Sobra nas contas", valor: "200,00" });
    expect(buildHomeViewModel(resumo(), inicio(), null).deposito).toEqual({
      tipo: "falta",
      titulo: "Falta depositar",
      valor: "300,00",
    });
    expect(
      buildHomeViewModel(
        resumo({ deposit: dep({ balanceClosedAt: "2026-10-12T10:00:00Z" }) }),
        inicio(),
        null,
      ).deposito,
    ).toEqual({ tipo: "concluido", titulo: "Balanço de outubro concluído", valor: null });
  });

  it("cenário 14: no negativo", () => {
    const m = buildHomeViewModel(resumo({ shortfallCents: 120_000 }), inicio(), null);
    expect(m.negativo).toBe("Faturas e contas deste ciclo passam do limite em 1.200,00.");
    expect(m.metas.emFalta).toBe(true);
    expect(buildHomeViewModel(resumo(), inicio(), null).negativo).toBeNull();
  });

  it("cenário 2: fila com Pix, até 4 linhas e o ?fila=1", () => {
    const m = buildHomeViewModel(resumo(), inicio(), fila(8, 6, 5));
    expect(m.fila?.total).toBe(8);
    expect(m.fila?.pix).toBe("6 são Pix: o banco não diz o que foi, então só vocês sabem.");
    expect(m.fila?.linhas).toHaveLength(4);
    expect(m.fila?.linhas[0]).toMatchObject({
      detalhe: "Hoje · Pix · Inter",
      valor: "123,45",
      caminho: "/pix/t0?fila=1",
    });
    expect(m.fila?.link).toBe("Categorizar as 8");
  });

  it("singular do Pix e fila vazia some", () => {
    expect(buildHomeViewModel(resumo(), inicio(), fila(2, 1, 2)).fila?.pix).toBe(
      "1 é Pix: o banco não diz o que foi, então só vocês sabem.",
    );
    expect(buildHomeViewModel(resumo(), inicio(), fila(2, 0, 2)).fila?.pix).toBeNull();
    expect(buildHomeViewModel(resumo(), inicio(), fila(0, 0)).fila).toBeNull();
  });

  it("cenário 10 e dias restantes", () => {
    expect(textoDeRestantes("2026-11-10", "2026-11-10")).toBe("Último dia do ciclo");
    expect(textoDeRestantes("2026-11-09", "2026-11-10")).toBe("1 dia restante");
    const m = buildHomeViewModel(
      resumo({ today: "2026-11-10" }),
      inicio({ closings: [{ cardId: "c1", label: "Bradesco", closesOn: "2026-10-28" }] }),
      null,
    );
    expect(m.fechamentos?.hoje.pos).toBe(1);
    expect(m.fechamentos?.pontos[0]).toMatchObject({ data: "28/10", fechou: true });
    expect(m.fechamentos?.fim).toBe("fim · 10/11");
  });

  it("cenário 9: categorias e a filha em % da mãe", () => {
    const m = buildHomeViewModel(
      resumo(),
      inicio({
        categories: [
          {
            id: "k1",
            name: "Mercado",
            amountCents: 178_000,
            children: [{ id: "k2", name: "Higienópolis", amountCents: 62_000 }],
          },
          { id: "k3", name: "Lazer", amountCents: 89_000, children: [] },
        ],
      }),
      null,
    );
    expect(m.categorias[0]?.filhas[0]?.texto).toBe("620,00 · 35%");
    expect(m.categorias[0]).toMatchObject({ maior: true, largura: 100 });
    expect(m.categorias[1]).toMatchObject({ maior: false, largura: 50 });
  });

  it("saldo em conta (TASK-0225): sem conta é nulo; o asterisco diz sair ou diminuir, com a transferência única", () => {
    expect(buildHomeViewModel(resumo(), inicio(), null).saldo).toBeNull();
    const conta = (id: string, banco: string, saldo: number) => ({
      id,
      bankName: banco,
      bankColor: null,
      connectionLabel: "[TEST] Conexão",
      kind: "corrente" as const,
      name: "[TEST] Conta",
      balanceCents: saldo,
      overdraftCents: 0,
      balanceAt: "2026-10-11T09:00:00Z",
    });
    const sai = buildHomeViewModel(
      resumo(),
      inicio({ accounts: [conta("a", "[TEST] Inter", -82_000), conta("b", "[TEST] Bradesco", 150_000)] }),
      null,
    ).saldo;
    expect(sai).toEqual({
      cents: 68_000,
      guardadoCents: 0,
      chequeCents: 82_000,
      nota: { sai: true, cents: 82_000, quantas: 1, unica: { de: "[TEST] Bradesco", para: "[TEST] Inter" } },
    });
    const diminui = buildHomeViewModel(
      resumo(),
      inicio({ accounts: [conta("a", "[TEST] Inter", -236_149), conta("b", "[TEST] Bradesco", 54_657)] }),
      null,
    ).saldo;
    expect(diminui?.nota).toMatchObject({ sai: false, cents: 54_657 });
    const duas = buildHomeViewModel(
      resumo(),
      inicio({
        accounts: [
          conta("a", "[TEST] Inter", -50_000),
          conta("b", "[TEST] Bradesco", 30_000),
          conta("c", "[TEST] Itaú", 20_000),
        ],
      }),
      null,
    ).saldo;
    expect(duas?.nota).toEqual({ sai: true, cents: 50_000, quantas: 2, unica: null });
    const semFonte = buildHomeViewModel(
      resumo(),
      inicio({ accounts: [conta("a", "[TEST] Inter", -100)] }),
      null,
    );
    expect(semFonte.saldo?.nota).toBeNull();
  });

  it("próximo ciclo só com valor, insight, sem bancos e atualização", () => {
    expect(buildHomeViewModel(resumo(), inicio(), null).proximoCiclo).toBeNull();
    const m = buildHomeViewModel(
      resumo(),
      inicio({
        hasBanks: false,
        insight: { text: "[TEST] 6.410,00", localDate: "2026-10-11", alert: true },
        nextCycle: { key: "2026-11", startsOn: "2026-11-11", endsOn: "2026-12-10", committedCents: 500_000 },
        lastSync: { at: "2026-10-11T09:12:00Z", banks: ["Itaú", "Inter"] },
        failedBanks: [{ id: "b1", name: "Inter" }],
      }),
      null,
    );
    expect(m.semBancos).toBe(true);
    expect(m.insight).toEqual({ texto: "[TEST] 6.410,00", alerta: true });
    expect(m.proximoCiclo).toEqual({
      valor: "5.000,00",
      texto: "Compras e parcelas que fecham entre 11/11 e 10/12.",
    });
    expect(m.atualizacao).toEqual({
      texto: "Atualizado hoje às 06:12",
      bancos: "Itaú · Inter",
      falhas: [{ id: "b1", texto: "Inter não atualizou" }],
    });
    expect(buildHomeViewModel(resumo(), inicio(), null).atualizacao.texto).toBe("Ainda sem atualização");
  });

  it("sinais da pílula e datas de atualização", () => {
    expect(pilulaDeRitmo(-5)).toEqual({ texto: "−5%", cor: "#0A7D50" });
    expect(pilulaDeRitmo(0).texto).toBe("0%");
    expect(textoDeAtualizacao("2026-10-10T12:00:00Z", "2026-10-11")).toBe("Atualizado ontem às 09:00");
    expect(textoDeAtualizacao("2026-10-01T12:00:00Z", "2026-10-11")).toBe("Atualizado em 01/10 às 09:00");
  });
});
