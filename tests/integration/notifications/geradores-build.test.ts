import { describe, expect, it } from "vitest";
import type { CycleSummary } from "../../../src/shared/cycle-summary";
import { avisoIa } from "../../../src/worker/notifications/generators/aviso-ia";
import { balanco } from "../../../src/worker/notifications/generators/balanco";
import { consentimento } from "../../../src/worker/notifications/generators/consentimento";
import { faturaPaga } from "../../../src/worker/notifications/generators/fatura-paga";
import { metaDia } from "../../../src/worker/notifications/generators/meta-dia";
import { negativo } from "../../../src/worker/notifications/generators/negativo";
import { pendencias } from "../../../src/worker/notifications/generators/pendencias";
import { pixRecebido } from "../../../src/worker/notifications/generators/pix-recebido";
import { rendaDolar } from "../../../src/worker/notifications/generators/renda-dolar";
import type { GeneratorCtx } from "../../../src/worker/notifications/generators/types";
import { vencimento } from "../../../src/worker/notifications/generators/vencimento";

// Textos, singular e plural, valores e chaves dos dez geradores (TASK-0702). Tudo [TEST].
const ctx: GeneratorCtx = {
  householdId: "lar-1",
  today: "2026-10-12",
  nowIso: "2026-10-12T11:05:00.000Z",
  slot: "manha",
  memberCount: 2,
};
const res = (...linhas: Record<string, unknown>[]) => ({ results: linhas }) as unknown as D1Result;
const resumo = (parcial: object) => parcial as CycleSummary;

describe("pendencias", () => {
  const roda = (c: object, slot: GeneratorCtx["slot"] = "meio_dia") =>
    pendencias.build({ ...ctx, slot }, [res(c as Record<string, unknown>)], {});
  it("plural, com Pix e sugestões", () => {
    const [n] = roda({ todos: 7, pix: 3, sugeridas_todos: 4 });
    expect(n?.title).toBe("7 itens para categorizar");
    expect(n?.body).toBe("3 são Pix. A IA já sugeriu categoria para 4.");
    expect(n?.dedupeKey).toBe("pendencias:2026-10-12:meio_dia");
    expect(n?.link).toBe("/para-categorizar");
  });
  it("singular e partes com zero omitidas", () => {
    expect(roda({ todos: 1, pix: 1, sugeridas_todos: 0 })[0]).toMatchObject({
      title: "1 item para categorizar",
      body: "1 é Pix.",
    });
    expect(roda({ todos: 2, pix: 0, sugeridas_todos: 2 })[0]?.body).toBe("A IA já sugeriu categoria para 2.");
    expect(roda({ todos: 2, pix: 0, sugeridas_todos: 0 })[0]?.body).toBe("Toque para categorizar.");
  });
  it("sem pendentes, nada", () => {
    expect(roda({ todos: 0, pix: 0, sugeridas_todos: 0 })).toEqual([]);
  });
});

describe("meta_dia", () => {
  it("abaixo da meta avisa; igual, acima ou nulo não", () => {
    const [n] = metaDia.build(ctx, [], {
      cycle: resumo({ canSpendDiffCents: -5097, canSpendTodayCents: 12741, dailyTargetCents: 17838 }),
    });
    expect(n?.title).toBe("Abaixo da meta de hoje");
    expect(n?.body).toBe("Pode gastar hoje: 127,41 · meta por dia: 178,38");
    expect(n?.dedupeKey).toBe("meta_dia:2026-10-12:manha");
    for (const diff of [0, 100, null]) {
      expect(
        metaDia.build(ctx, [], {
          cycle: resumo({ canSpendDiffCents: diff, canSpendTodayCents: 1, dailyTargetCents: 1 }),
        }),
      ).toEqual([]);
    }
    expect(metaDia.build(ctx, [], {})).toEqual([]);
  });
});

describe("vencimento", () => {
  const roda = (faturas: Record<string, unknown>[], contas: Record<string, unknown>[] = []) =>
    vencimento.build(ctx, [res(...faturas), res(...contas)], {});
  it("fatura em 3 dias, amanhã e hoje", () => {
    const fat = (id: string, due_on: string) => ({
      id,
      card_id: "c1",
      due_on,
      amount_cents: 198000,
      card_name: "Itaú",
    });
    const [a, b, c] = roda([fat("a", "2026-10-15"), fat("b", "2026-10-13"), fat("c", "2026-10-12")]);
    expect(a).toMatchObject({
      title: "Fatura Itaú vence em 3 dias",
      body: "1.980,00 · vence 15/10 · ainda não foi paga",
      dedupeKey: "vencimento:fatura:c1:2026-10-15",
      link: "/contas",
    });
    expect(b?.title).toBe("Fatura Itaú vence amanhã");
    expect(c?.title).toBe("Fatura Itaú vence hoje");
  });
  it("conta fixa, com e sem valor", () => {
    const [a, b] = roda(
      [],
      [
        { id: "o1", due_on: "2026-10-14", expected_cents: 15000, name: "Aluguel" },
        { id: "o2", due_on: "2026-10-14", expected_cents: 0, name: "Luz" },
      ],
    );
    expect(a).toMatchObject({
      title: "Aluguel vence em 2 dias",
      body: "150,00 · vence 14/10 · ainda não foi paga",
      dedupeKey: "vencimento:conta:o1",
    });
    expect(b?.body).toBe("vence 14/10 · ainda não foi paga");
  });
});

describe("pix_recebido", () => {
  it("com e sem nome", () => {
    const [a, b] = pixRecebido.build(
      ctx,
      [
        res(
          { id: "t1", counterparty_name: "MARIANA S", amount_cents: 150000 },
          { id: "t2", counterparty_name: null, amount_cents: 500 },
        ),
      ],
      {},
    );
    expect(a).toMatchObject({
      title: "Pix recebido de MARIANA S",
      body: "+1.500,00 · toque para classificar",
      dedupeKey: "pix_recebido:t1",
      link: "/pix-recebido/t1",
    });
    expect(b?.title).toBe("Pix recebido");
  });
});

describe("balanco", () => {
  const ciclo = (neededCents: number, endsOn = "2026-10-12", balanceClosedAt: string | null = null) =>
    resumo({ cycle: { key: "2026-09", endsOn }, deposit: { neededCents, balanceClosedAt } });
  it("falta depositar, coberto (2 e 1 pessoa)", () => {
    expect(balanco.build(ctx, [], { cycle: ciclo(183980) })[0]).toMatchObject({
      title: "Lembrete do balanço",
      body: "Falta depositar 1.839,80 para cobrir as contas do ciclo.",
      dedupeKey: "balanco:2026-09",
    });
    expect(balanco.build(ctx, [], { cycle: ciclo(0) })[0]?.body).toBe(
      "As contas do ciclo estão cobertas. Concluam o balanço do mês.",
    );
    expect(balanco.build({ ...ctx, memberCount: 1 }, [], { cycle: ciclo(0) })[0]?.body).toBe(
      "Conclua o balanço do mês.",
    );
  });
  it("fora do último dia ou com balanço concluído, nada", () => {
    expect(balanco.build(ctx, [], { cycle: ciclo(1, "2026-10-13") })).toEqual([]);
    expect(balanco.build(ctx, [], { cycle: ciclo(1, "2026-10-12", "2026-10-12T10:00:00Z") })).toEqual([]);
  });
});

describe("fatura_paga e consentimento", () => {
  it("fatura paga", () => {
    const linha = { id: "b1", card_id: "c1", card_name: "Itaú", amount_cents: 198000, paid_on: "2026-10-11" };
    expect(faturaPaga.build(ctx, [res(linha)], {})[0]).toMatchObject({
      title: "Fatura Itaú paga",
      body: "1.980,00 · paga em 11/10",
      dedupeKey: "fatura_paga:b1",
      link: "/cartoes/c1",
    });
  });
  it("consentimento leva a data na chave", () => {
    const linha = { id: "bi1", institution_name: "Nubank", expira_em: "2026-11-01" };
    expect(consentimento.build(ctx, [res(linha)], {})[0]).toMatchObject({
      title: "Consentimento do Nubank vence em 01/11",
      body: "Renove para o banco continuar atualizando.",
      dedupeKey: "consentimento:bi1:2026-11-01",
      link: "/configuracoes/bancos/bi1",
    });
  });
});

describe("renda_dolar", () => {
  it("cotação com duas casas, e sem cotação", () => {
    const [a, b] = rendaDolar.build(
      ctx,
      [
        res(
          { id: "r1", name: "Salário", amount_cents: 1084240, fx_rate: 54212 },
          { id: "r2", name: "Salário", amount_cents: 1000, fx_rate: null },
        ),
      ],
      {},
    );
    expect(a?.title).toBe("Salário em dólar chegou");
    expect(a?.body).toBe("Salário · 10.842,40 recebidos · cotação de referência 5,42");
    expect(a?.dedupeKey).toBe("renda_dolar:r1");
    expect(b?.body).toBe("Salário · 10,00 recebidos");
  });
});

describe("aviso_ia", () => {
  const ciclo = (spentCents: number) =>
    resumo({ cycle: { key: "2026-09" }, spentCents, spendLimitCents: 100000 });
  it("dispara quando o gasto chega ao percentual, uma vez por ciclo", () => {
    const [n] = avisoIa.build(ctx, [res({ id: "a1", threshold: 80 })], { cycle: ciclo(81000) });
    expect(n).toMatchObject({
      title: "O gasto passou de 80% do limite",
      body: "810,00 de 1.000,00 no ciclo.",
      dedupeKey: "aviso_ia:a1:2026-09",
    });
    expect(avisoIa.build(ctx, [res({ id: "a1", threshold: 80 })], { cycle: ciclo(79999) })).toEqual([]);
  });
  it("sem limite, nada", () => {
    expect(
      avisoIa.build(ctx, [res({ id: "a1", threshold: 80 })], {
        cycle: resumo({ cycle: { key: "k" }, spentCents: 5, spendLimitCents: null }),
      }),
    ).toEqual([]);
  });
});

describe("negativo", () => {
  it("só com shortfall positivo", () => {
    const cycle = (s: number | null) => resumo({ cycle: { key: "2026-09" }, shortfallCents: s });
    expect(negativo.build(ctx, [], { cycle: cycle(45000) })[0]).toMatchObject({
      title: "Vocês entraram no negativo",
      body: "Faturas e contas deste ciclo passam do limite em 450,00.",
      dedupeKey: "negativo:2026-09",
    });
    expect(negativo.build(ctx, [], { cycle: cycle(0) })).toEqual([]);
    expect(negativo.build(ctx, [], { cycle: cycle(null) })).toEqual([]);
  });
});
