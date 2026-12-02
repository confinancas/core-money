import { env } from "cloudflare:test";
import type { Hono } from "hono";
import { beforeEach, describe, expect, it } from "vitest";
import { type RelatorioDoCiclo, RelatorioDoCicloSchema } from "../../../src/shared/api/reports";
import { createApp } from "../../../src/worker/app";
import { ensureCalendar } from "../../../src/worker/cycle/calendar";
import { createDb } from "../../../src/worker/db/client";
import { newMeter } from "../../../src/worker/db/metered-d1";
import type { AppEnv } from "../../../src/worker/env";
import { aquecerOPortao, callApi, semearPronto } from "../helpers/app";
import { AGORA, criarLar, criarOutroLar, type Lar } from "../helpers/regras";

// Relatório mensal (TASK-1001): GET /api/reports/:cycleKey. Tudo [TEST]. Hoje é 10/11/2026: o ciclo 2026-10 (11/10 a
// 10/11) ainda não fechou; o 2026-09 (11/09 a 10/10) é o último fechado.

beforeEach(async () => {
  await semearPronto(env.DB);
  await aquecerOPortao(createApp({}));
});

const appDoLar = (lar: { householdId: string; memberId: string }): Hono<AppEnv> =>
  createApp({ resolveSession: async () => lar, agora: () => new Date(AGORA) });

const ler = async (lar: Lar, caminho: string): Promise<RelatorioDoCiclo> =>
  RelatorioDoCicloSchema.parse(await (await callApi(appDoLar(lar), "GET", `/api/reports/${caminho}`)).json());

type Semente = {
  ciclo: string;
  movement: string;
  cents: number;
  cartao?: boolean;
  tipo?: string | null;
  categoria?: string | null;
  oculta?: boolean;
  contraparte?: string;
  aceita?: boolean;
  contaFixa?: string;
  incomeKind?: string;
};
let seq = 0;

async function tx(lar: Lar, s: Semente): Promise<string> {
  seq += 1;
  const id = `[TEST] tx-${seq}`;
  const dia = `${s.ciclo}-15`;
  await env.DB.prepare(
    `INSERT INTO transactions (id, household_id, external_id, bank_item_id, account_id, card_id, movement, occurred_at,
       local_date, amount_cents, original_description, counterparty_name, cycle_key, spend_type, category_id, hidden,
       card_would_accept, fixed_bill_id, income_kind, categorized_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      lar.householdId,
      `[TEST] ext-${id}`,
      lar.bankItemId,
      s.cartao ? null : lar.accountId,
      s.cartao ? lar.cardId : null,
      s.movement,
      `${dia}T12:00:00.000Z`,
      dia,
      s.cents,
      `[TEST] ${id}`,
      s.contraparte ?? null,
      s.ciclo,
      s.tipo ?? null,
      s.categoria ?? null,
      s.oculta ? 1 : 0,
      s.aceita === undefined ? null : s.aceita ? 1 : 0,
      s.contaFixa ?? null,
      s.incomeKind ?? null,
      AGORA,
      AGORA,
    )
    .run();
  return id;
}

async function categoria(lar: Lar, id: string, nome: string, mae: string | null): Promise<string> {
  const cid = `[TEST] ${id}`;
  await env.DB.prepare(
    "INSERT INTO categories (id, household_id, name, color, parent_id, default_spend_type, sort) VALUES (?, ?, ?, '#000000', ?, NULL, 99)",
  )
    .bind(cid, lar.householdId, nome, mae)
    .run();
  return cid;
}

const calendario = (lar: Lar) =>
  ensureCalendar(createDb(env.DB, newMeter()), lar.householdId, "2026-01-01", "2026-11-30");

// Setembro do cenário 1: renda 16.568,70; tipos 6.460 / 1.990 / 830 / 410 / 1.000 / 710.
async function setembro(lar: Lar) {
  await calendario(lar);
  await tx(lar, { ciclo: "2026-09", movement: "pix_recebido", cents: 1656870, incomeKind: "variavel" });
  const valores: [string, number][] = [
    ["fixos", 646000],
    ["conforto", 199000],
    ["educacao", 83000],
    ["extras", 41000],
    ["metas", 100000],
    ["prazeres", 71000],
  ];
  for (const [tipo, cents] of valores) {
    await tx(lar, { ciclo: "2026-09", movement: "boleto", cents: -cents, tipo });
  }
}

describe("GET /api/reports", () => {
  it("cenário 1: setembro, totais e linhas por tipo, na ordem do protótipo", async () => {
    const lar = await criarLar();
    await setembro(lar);
    const r = await ler(lar, "2026-09");
    expect(r.totals).toMatchObject({ incomeCents: 1656870, spentCents: 1140000, savedCents: 516870 });
    expect(r.spendTypes.map((t) => t.type)).toEqual([
      "fixos",
      "conforto",
      "educacao",
      "extras",
      "metas",
      "prazeres",
      "investimentos",
    ]);
    const fixos = r.spendTypes[0];
    expect(fixos).toMatchObject({ planPct: 35, realizedPct: 39 });
    expect(r.spendTypes[3]?.realizedPct).toBe(2.5);
    expect(r.spendTypes[6]).toMatchObject({ amountCents: 516870, realizedPct: 31.2 });
    expect(r.cycle).toEqual({ key: "2026-09", startsOn: "2026-09-11", endsOn: "2026-10-10" });
    // Gastou = soma dos tipos sem Investimentos.
    expect(r.spendTypes.slice(0, 6).reduce((s, t) => s + t.amountCents, 0)).toBe(r.totals.spentCents);
  });

  it("o plano vem da fotografia do ciclo; sem ela, dos percentuais atuais do lar", async () => {
    const lar = await criarLar();
    await setembro(lar);
    await env.DB.prepare("UPDATE cycles SET pct_fixed = 35 WHERE household_id = ? AND key = '2026-09'")
      .bind(lar.householdId)
      .run();
    await env.DB.prepare("UPDATE households SET pct_fixed = 40 WHERE id = ?").bind(lar.householdId).run();
    expect((await ler(lar, "2026-09")).spendTypes[0]?.planPct).toBe(35);
    await env.DB.prepare("UPDATE cycles SET pct_fixed = NULL WHERE household_id = ?")
      .bind(lar.householdId)
      .run();
    expect((await ler(lar, "2026-09")).spendTypes[0]?.planPct).toBe(40);
  });

  it("cenário 9: ciclo atual, inexistente, outro lar e sem sessão", async () => {
    const lar = await criarLar();
    await setembro(lar);
    await tx(lar, { ciclo: "2026-10", movement: "compra", cents: -1000, cartao: true });
    for (const chave of ["2026-10", "2026-11", "1999-01", "abc"]) {
      const res = await callApi(appDoLar(lar), "GET", `/api/reports/${chave}`);
      expect(res.status).toBe(404);
      expect(await res.json()).toMatchObject({ error: "ciclo_indisponivel" });
    }
    const outro = await criarOutroLar();
    const res = await callApi(appDoLar(outro), "GET", "/api/reports/2026-09");
    expect(res.status).toBe(404);
    expect((await callApi(appDoLar(outro), "GET", "/api/reports/latest")).status).toBe(404);
    expect((await callApi(createApp({}), "GET", "/api/reports/2026-09")).status).toBe(401);
  });

  it("latest é o último fechado, com vizinhos", async () => {
    const lar = await criarLar();
    await setembro(lar);
    await tx(lar, { ciclo: "2026-08", movement: "compra", cents: -5000, cartao: true });
    const r = await ler(lar, "latest");
    expect(r.cycle.key).toBe("2026-09");
    expect(r.prevCycleKey).toBe("2026-08");
    expect(r.nextCycleKey).toBeNull();
    const ago = await ler(lar, "2026-08");
    expect(ago).toMatchObject({ prevCycleKey: null, nextCycleKey: "2026-09" });
  });

  it("cenários 2 e 3: ocultos fora de tudo; canais cartão e Pix; boleto e Pix de corretora fora do bloco", async () => {
    const lar = await criarLar();
    await setembro(lar);
    await tx(lar, { ciclo: "2026-09", movement: "compra", cents: -920000, cartao: true, tipo: "prazeres" });
    for (let i = 0; i < 21; i += 1) {
      await tx(lar, {
        ciclo: "2026-09",
        movement: "pix_enviado",
        cents: i === 0 ? -121000 : -5000,
        tipo: "prazeres",
        aceita: i === 0,
      });
    }
    await tx(lar, {
      ciclo: "2026-09",
      movement: "pix_enviado",
      cents: -18000,
      oculta: true,
      tipo: "prazeres",
    });
    await tx(lar, { ciclo: "2026-09", movement: "pix_enviado", cents: -77000, tipo: "investimentos" });
    const r = await ler(lar, "2026-09");
    // 121.000 + 20 × 5.000 = 221.000
    expect(r.channels).toMatchObject({
      cardCents: 920000,
      pixCents: 221000,
      pixCount: 21,
      cardPct: 81,
      pixPct: 19,
    });
    expect(r.topPix).toHaveLength(5);
    expect(r.topPix[0]).toMatchObject({ amountCents: -121000, cardWouldAccept: true });
    expect(r.topPix.every((p) => p.amountCents !== -18000)).toBe(true);
    // Gastou: os 6 tipos (setembro) + cartão + Pix; o oculto e o Pix de Investimentos ficam fora; o boleto de setembro entra.
    expect(r.totals.spentCents).toBe(1140000 + 920000 + 221000);
  });

  it("cenários 4 e 5: categorias com filha, anterior e média do ano", async () => {
    const lar = await criarLar();
    await setembro(lar);
    const mercado = await categoria(lar, "mercado", "Mercado", null);
    const higi = await categoria(lar, "higi", "Higienópolis", mercado);
    await tx(lar, { ciclo: "2026-09", movement: "compra", cents: -104000, cartao: true, categoria: mercado });
    await tx(lar, { ciclo: "2026-09", movement: "compra", cents: -56000, cartao: true, categoria: higi });
    await tx(lar, {
      ciclo: "2026-09",
      movement: "compra",
      cents: -9000,
      cartao: true,
      categoria: higi,
      oculta: true,
    });
    await tx(lar, { ciclo: "2026-08", movement: "compra", cents: -154000, cartao: true, categoria: mercado });
    await tx(lar, { ciclo: "2026-08", movement: "compra", cents: -44000, cartao: true, categoria: higi });
    const r = await ler(lar, "2026-09");
    const m = r.categories.find((c) => c.id === mercado);
    expect(m).toMatchObject({ currentCents: 160000, previousCents: 198000 });
    expect(m?.children).toEqual([
      { id: higi, name: "Higienópolis", currentCents: 56000, previousCents: 44000, shareOfParentPct: 35 },
    ]);
    // Só setembro e agosto têm transação: a média divide por 2 ciclos com transação até setembro (jan a jul ficam sem).
    expect(m?.yearAvgCents).toBe(Math.round((160000 + 198000) / 2));
    // Σ das mães = Gastou − sem categoria (aqui, os seis boletos do cenário 1 não têm categoria).
    expect(r.categories.reduce((s, c) => s + c.currentCents, 0)).toBe(r.totals.spentCents - 1140000);
  });

  it("cenário 5: média do ano divide pelo número de ciclos com transação desde janeiro", async () => {
    const lar = await criarLar();
    await calendario(lar);
    const mercado = await categoria(lar, "mercado", "Mercado", null);
    for (const ciclo of ["2026-06", "2026-07", "2026-08", "2026-09"]) {
      await tx(lar, { ciclo, movement: "compra", cents: -100000, cartao: true, categoria: mercado });
    }
    const r = await ler(lar, "2026-09");
    expect(r.categories[0]?.yearAvgCents).toBe(100000);
    await tx(lar, { ciclo: "2026-09", movement: "compra", cents: -100000, cartao: true, categoria: mercado });
    expect((await ler(lar, "2026-09")).categories[0]?.yearAvgCents).toBe(125000);
  });

  it("cenário 6: cartões no ano com a mesma escala; só os com gasto", async () => {
    const lar = await criarLar();
    await calendario(lar);
    const segundo = crypto.randomUUID();
    await env.DB.prepare(
      "INSERT INTO cards (id, bank_item_id, last4, name) VALUES (?, ?, '9999', '[TEST] Cartão 2')",
    )
      .bind(segundo, lar.bankItemId)
      .run();
    const outroId = await tx(lar, { ciclo: "2026-01", movement: "compra", cents: -50000, cartao: true });
    await env.DB.prepare("UPDATE transactions SET card_id = ? WHERE id = ?").bind(segundo, outroId).run();
    await tx(lar, { ciclo: "2026-09", movement: "compra", cents: -290000, cartao: true });
    await tx(lar, { ciclo: "2026-09", movement: "estorno", cents: 10000, cartao: true });
    const r = await ler(lar, "2026-09");
    expect(r.cardsYear.months).toHaveLength(9);
    expect(r.cardsYear.maxCents).toBe(280000);
    expect(r.cardsYear.cards).toHaveLength(2);
    const principal = r.cardsYear.cards.find((c) => c.cardId === lar.cardId);
    expect(principal?.byMonth[8]).toBe(280000);
    expect(principal?.label).toContain("final 1234");
  });

  it("cenário 7: primeiro ciclo fechado não tem anterior", async () => {
    const lar = await criarLar();
    await setembro(lar);
    const r = await ler(lar, "2026-09");
    expect(r.prevCycleKey).toBeNull();
    expect(r.categories.every((c) => c.previousCents === 0)).toBe(true);
  });

  it("cenário 8: gastou mais que a renda deixa Investimentos negativo", async () => {
    const lar = await criarLar();
    await calendario(lar);
    await tx(lar, { ciclo: "2026-09", movement: "pix_recebido", cents: 100000, incomeKind: "variavel" });
    await tx(lar, { ciclo: "2026-09", movement: "compra", cents: -150000, cartao: true, tipo: "prazeres" });
    const r = await ler(lar, "2026-09");
    expect(r.totals.savedCents).toBe(-50000);
    expect(r.spendTypes[6]).toMatchObject({ amountCents: -50000, realizedPct: -50 });
  });

  it("renda zero: realizado nulo", async () => {
    const lar = await criarLar();
    await calendario(lar);
    await tx(lar, { ciclo: "2026-09", movement: "compra", cents: -150000, cartao: true, tipo: "prazeres" });
    const r = await ler(lar, "2026-09");
    expect(r.spendTypes.every((t) => t.realizedPct === null)).toBe(true);
  });

  it("cenário 12: previsto e real das contas fixas; metas fora; sem contas o bloco some", async () => {
    const lar = await criarLar();
    await setembro(lar);
    expect((await ler(lar, "2026-09")).fixedBills).toBeNull();
    const conta = async (id: string, nome: string, tipo: string) => {
      await env.DB.prepare(
        `INSERT INTO fixed_bills (id, household_id, name, amount_cents, due_day, payment_method, source, spend_type)
         VALUES (?, ?, ?, 1, 19, 'boleto', 'manual', ?)`,
      )
        .bind(id, lar.householdId, nome, tipo)
        .run();
    };
    const ocorrencia = (conta: string, previsto: number, status: string) =>
      env.DB.prepare(
        `INSERT INTO fixed_bill_occurrences (id, fixed_bill_id, cycle_key, due_on, expected_cents, status)
         VALUES (?, ?, '2026-09', '2026-09-19', ?, ?)`,
      )
        .bind(crypto.randomUUID(), conta, previsto, status)
        .run();
    await conta("[TEST] c-aluguel", "Aluguel", "fixos");
    await conta("[TEST] c-energia", "Energia", "fixos");
    await conta("[TEST] c-escola", "Escola", "educacao");
    await conta("[TEST] c-meta", "Cofrinho", "metas");
    await ocorrencia("[TEST] c-aluguel", 500000, "paga");
    await ocorrencia("[TEST] c-energia", 25000, "paga");
    await ocorrencia("[TEST] c-escola", 0, "pendente");
    await ocorrencia("[TEST] c-meta", 9000, "paga");
    await tx(lar, { ciclo: "2026-09", movement: "boleto", cents: -31000, contaFixa: "[TEST] c-energia" });
    await tx(lar, {
      ciclo: "2026-09",
      movement: "compra",
      cents: -10000,
      cartao: true,
      contaFixa: "[TEST] c-energia",
    });
    await tx(lar, { ciclo: "2026-09", movement: "boleto", cents: -9000, contaFixa: "[TEST] c-meta" });
    const r = (await ler(lar, "2026-09")).fixedBills;
    // Aluguel: paga sem transação (vale o previsto). Energia: 31.000 + 10.000 no cartão. Escola: pendente, 0. Metas fora.
    expect(r?.items.map((i) => [i.name, i.projectedCents, i.actualCents])).toEqual([
      ["Aluguel", 500000, 500000],
      ["Energia", 25000, 41000],
      ["Escola", 0, 0],
    ]);
    expect(r).toMatchObject({ projectedCents: 525000, actualCents: 541000 });
  });

  it("para revisar conta só a fila do ciclo; os dois parceiros veem o mesmo relatório", async () => {
    const lar = await criarLar();
    await setembro(lar);
    const id = await tx(lar, { ciclo: "2026-09", movement: "compra", cents: -1000, cartao: true });
    await env.DB.prepare("UPDATE transactions SET categorized_at = NULL WHERE household_id = ?")
      .bind(lar.householdId)
      .run();
    await env.DB.prepare("UPDATE transactions SET categorized_at = ? WHERE id <> ?").bind(AGORA, id).run();
    const r = await ler(lar, "2026-09");
    expect(r.toReviewCount).toBe(1);
    const conjuge = crypto.randomUUID();
    await env.DB.prepare(
      "INSERT INTO members (id, household_id, name, role, created_at) VALUES (?, ?, '[TEST] Pessoa B', 'conjuge', ?)",
    )
      .bind(conjuge, lar.householdId, AGORA)
      .run();
    expect(await ler({ ...lar, memberId: conjuge }, "2026-09")).toEqual(r);
  });
});
