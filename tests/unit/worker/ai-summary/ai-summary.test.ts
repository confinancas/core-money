import { describe, expect, it } from "vitest";
import type { RelatorioDoCiclo } from "../../../../src/shared/api/reports";
import { buildSummaryNumbers } from "../../../../src/worker/reports/ai-summary/numbers";
import { buildBatchRequest, SYSTEM_PROMPT } from "../../../../src/worker/reports/ai-summary/prompt";
import { extractNumbers, validateNumbers } from "../../../../src/worker/reports/ai-summary/validate";

// Resumo do mês (TASK-1002): números, validador e pedido. Tudo [TEST].
const base = (key: string, income: number, spent: number): RelatorioDoCiclo => ({
  cycle: { key, startsOn: `${key}-11`, endsOn: `${key}-28` },
  prevCycleKey: null,
  nextCycleKey: null,
  totals: { incomeCents: income, spentCents: spent, savedCents: income - spent, keptUsdCents: 500_000 },
  spendTypes: [
    { type: "fixos", planPct: 35, amountCents: 646_000, realizedPct: 39 },
    { type: "investimentos", planPct: 25, amountCents: income - spent, realizedPct: 31.2 },
  ],
  fixedBills: null,
  channels: { cardCents: 0, pixCents: 0, cardPct: 0, pixPct: 0, pixCount: 0 },
  topPix: [],
  categories: ["A", "B", "C", "D", "E", "F"].map((n, i) => ({
    id: n,
    name: `[TEST] ${n}`,
    currentCents: 100_000 + i * 10_000,
    previousCents: 100_000,
    yearAvgCents: 105_000,
    children: [],
  })),
  cardsYear: { months: [], maxCents: 0, cards: [] },
  toReviewCount: 0,
  aiSummary: null,
});
const atual = base("2026-09", 1_656_870, 1_140_000);
const anterior = base("2026-08", 1_600_000, 1_200_000);

describe("buildSummaryNumbers", () => {
  it("guardado, pontos, tipos e dólar saem do código", () => {
    const n = buildSummaryNumbers(atual, anterior, 2);
    expect(n).toMatchObject({
      pessoas: 2,
      mes: "setembro",
      mesAnterior: "agosto",
      entrou: "16.568,70",
      economizou: "5.168,70",
      guardadoPct: "31%",
      guardadoPctAnterior: "25%",
      variacaoGuardado: "6 pontos",
      direcaoGuardado: "mais",
      ficouEmDolar: "5.000,00",
    });
    expect(n.tipos[0]).toEqual({
      tipo: "Custos fixos",
      plano: "35%",
      realizado: "39%",
      diferenca: "4 pontos",
      situacao: "acima",
      valor: "6.460,00",
    });
  });

  it("sem ciclo anterior os campos de anterior são nulos; um membro vira pessoas 1", () => {
    const n = buildSummaryNumbers(atual, null, 1);
    expect(n.pessoas).toBe(1);
    expect(n).toMatchObject({ mesAnterior: null, guardadoPctAnterior: null, variacaoGuardado: null });
    expect(n.categorias).toHaveLength(5);
    expect(n.categorias[0]).toMatchObject({ anterior: null, variacao: null, direcao: null });
  });

  it("as 5 categorias de maior variação absoluta; 1 ponto no singular", () => {
    const n = buildSummaryNumbers(
      atual,
      {
        ...anterior,
        totals: { ...anterior.totals, incomeCents: 1_000_000, spentCents: 683_130, savedCents: 316_870 },
      },
      2,
    );
    expect(n.categorias.map((c) => c.nome)).not.toContain("[TEST] A");
    expect(n.categorias[0]).toMatchObject({
      nome: "[TEST] F",
      variacao: "500,00",
      direcao: "subiu",
      acimaDaMediaDoAno: true,
    });
    expect(n.variacaoGuardado).toBe("1 ponto");
  });
});

describe("validateNumbers", () => {
  const n = buildSummaryNumbers(atual, anterior, 2);
  it("aceita números que vieram dos dados", () => {
    expect(validateNumbers("Vocês guardaram 31%, 6 pontos a mais, 5.168,70 de 16.568,70.", n)).toBe(true);
    expect(validateNumbers("Foram 6 ponto e 4 pontos.", n)).toBe(true);
  });
  it("rejeita valor, percentual e pontos fora", () => {
    expect(validateNumbers("Gastaram 1.234,00.", n)).toBe(false);
    expect(validateNumbers("Guardaram 32%.", n)).toBe(false);
    expect(validateNumbers("Subiu 7 pontos.", n)).toBe(false);
  });
  it("extrai os três tipos", () => {
    expect(extractNumbers("1.234,56 e 31% e 2,5 pontos")).toEqual({
      dinheiro: ["1.234,56"],
      percentuais: ["31%"],
      pontos: ["2,5"],
    });
  });
});

describe("buildBatchRequest", () => {
  it("tem modelo, formato e esforço; sem temperature; sem a marca", () => {
    const r = buildBatchRequest(buildSummaryNumbers(atual, null, 2), "2026-09");
    expect(r.custom_id).toBe("mes-2026-09");
    expect(r.params.model).toBe("claude-opus-5-5");
    expect(r.params.output_config).toMatchObject({ effort: "medium", format: { type: "json_schema" } });
    expect(r.params).not.toHaveProperty("temperature");
    expect(SYSTEM_PROMPT).toContain("app de finanças");
  });
});
