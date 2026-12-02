import { env } from "cloudflare:test";
import type { Hono } from "hono";
import { beforeEach, describe, expect, it } from "vitest";
import { RespostaDoInicioSchema } from "../../../src/shared/api/home";
import { createApp } from "../../../src/worker/app";
import type { AppEnv } from "../../../src/worker/env";
import { aquecerOPortao, callApi, semearPronto } from "../helpers/app";
import { AGORA, criarLar, criarOutroLar, inserirTransacao, type Lar } from "../helpers/regras";

// GET /api/home (TASK-0401) contra o D1 de teste. Dados [TEST]. Hoje é 10/11/2026 (AGORA), último dia do ciclo 2026-10.

beforeEach(async () => {
  await semearPronto(env.DB);
  await aquecerOPortao(createApp({}));
});

const appDoLar = (lar: { householdId: string; memberId: string }): Hono<AppEnv> =>
  createApp({ resolveSession: async () => lar, agora: () => new Date(AGORA) });

async function lerInicio(lar: Lar) {
  const resposta = await callApi(appDoLar(lar), "GET", "/api/home");
  expect(resposta.status).toBe(200);
  return RespostaDoInicioSchema.parse(await resposta.json());
}

async function ciclos(lar: Lar): Promise<void> {
  const linhas: [string, string, string][] = [
    ["2026-10", "2026-10-11", "2026-11-10"],
    ["2026-11", "2026-11-11", "2026-12-10"],
  ];
  await env.DB.batch(
    linhas.map(([k, i, f]) =>
      env.DB.prepare("INSERT INTO cycles (household_id, key, starts_on, ends_on) VALUES (?, ?, ?, ?)").bind(
        lar.householdId,
        k,
        i,
        f,
      ),
    ),
  );
}

async function gastar(
  lar: Lar,
  t: { valor: number; data?: string; categoria?: string | null; ciclo?: string; oculto?: boolean },
): Promise<string> {
  const id = await inserirTransacao(lar, {
    movement: "pix_enviado",
    amountCents: -t.valor,
    descricao: "[TEST] gasto",
    localDate: t.data ?? "2026-11-05",
    categoryId: t.categoria ?? null,
  });
  await env.DB.prepare("UPDATE transactions SET cycle_key = ?, hidden = ? WHERE id = ?")
    .bind(t.ciclo ?? "2026-10", t.oculto ? 1 : 0, id)
    .run();
  return id;
}

async function categoria(lar: Lar, id: string, nome: string, mae: string | null): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO categories (id, household_id, name, color, parent_id) VALUES (?, ?, ?, '#0E9A63', ?)",
  )
    .bind(id, lar.householdId, nome, mae)
    .run();
}

describe("GET /api/home", () => {
  it("401 sem sessão", async () => {
    const resposta = await callApi(createApp({}), "GET", "/api/home");
    expect(resposta.status).toBe(401);
  });

  it("lar sem banco: hasBanks falso e o resto vazio", async () => {
    const { householdId, memberId } = await criarOutroLar();
    const resposta = await callApi(appDoLar({ householdId, memberId }), "GET", "/api/home");
    const corpo = RespostaDoInicioSchema.parse(await resposta.json());
    expect(corpo.hasBanks).toBe(false);
    expect(corpo.categories).toEqual([]);
    expect(corpo.closings).toEqual([]);
    expect(corpo.insight).toBeNull();
    expect(corpo.lastSync).toBeNull();
    expect(corpo.limitSplit).toEqual({ fixos: 35, conforto: 10, educacao: 5, extras: 5, prazeres: 10 });
  });

  it("categorias: mãe, filha, oculto fora, soma igual ao gasto do resumo", async () => {
    const lar = await criarLar();
    await ciclos(lar);
    await categoria(lar, "k-mercado", "[TEST] Mercado", null);
    await categoria(lar, "k-hig", "[TEST] Higienópolis", "k-mercado");
    await categoria(lar, "k-lazer", "[TEST] Lazer", null);
    await gastar(lar, { valor: 117_000, categoria: "k-mercado" });
    await gastar(lar, { valor: 62_000, categoria: "k-hig" });
    await gastar(lar, { valor: 10_000, categoria: "k-lazer" });
    await gastar(lar, { valor: 5_000 });
    await gastar(lar, { valor: 31_250, categoria: "k-lazer", oculto: true });
    await gastar(lar, { valor: 99_900, categoria: "k-lazer", ciclo: "2026-09" });

    const inicio = await lerInicio(lar);
    expect(inicio.categories).toEqual([
      {
        id: "k-mercado",
        name: "[TEST] Mercado",
        amountCents: 179_000,
        children: [{ id: "k-hig", name: "[TEST] Higienópolis", amountCents: 62_000 }],
      },
      { id: "k-lazer", name: "[TEST] Lazer", amountCents: 10_000, children: [] },
      { id: null, name: "Sem categoria", amountCents: 5_000, children: [] },
    ]);

    const resumo = (await (await callApi(appDoLar(lar), "GET", "/api/cycle/summary")).json()) as {
      spentCents: number;
    };
    expect(inicio.categories.reduce((s, c) => s + c.amountCents, 0)).toBe(resumo.spentCents);
  });

  it("insight: só o de hoje; o de ontem não volta", async () => {
    const lar = await criarLar();
    await ciclos(lar);
    const grava = (id: string, data: string, texto: string) =>
      env.DB.prepare(
        `INSERT INTO insights (id, household_id, kind, cycle_key, local_date, text, status, created_at, updated_at)
         VALUES (?, ?, 'dia', '2026-10', ?, ?, 'pronto', ?, ?)`,
      )
        .bind(id, lar.householdId, data, texto, AGORA, AGORA)
        .run();
    await grava("i1", "2026-11-09", "[TEST] de ontem");
    expect((await lerInicio(lar)).insight).toBeNull();
    await grava("i2", "2026-11-10", "[TEST] de hoje 1.234,56");
    expect((await lerInicio(lar)).insight).toEqual({
      text: "[TEST] de hoje 1.234,56",
      localDate: "2026-11-10",
      alert: false,
    });
    await env.DB.prepare("UPDATE insights SET alert = 1 WHERE id = 'i2'").run();
    expect((await lerInicio(lar)).insight?.alert).toBe(true);
  });

  it("insight pendente (texto nulo) não aparece", async () => {
    const lar = await criarLar();
    await ciclos(lar);
    await env.DB.prepare(
      `INSERT INTO insights (id, household_id, kind, cycle_key, local_date, text, status, created_at, updated_at)
       VALUES ('i3', ?, 'dia', '2026-10', '2026-11-10', NULL, 'pendente', ?, ?)`,
    )
      .bind(lar.householdId, AGORA, AGORA)
      .run();
    expect((await lerInicio(lar)).insight).toBeNull();
  });

  it("fechamentos do ciclo, com o final quando dois cartões do mesmo banco aparecem", async () => {
    const lar = await criarLar();
    await ciclos(lar);
    const outro = crypto.randomUUID();
    await env.DB.prepare(
      "INSERT INTO cards (id, bank_item_id, last4, name) VALUES (?, ?, '9999', '[TEST] Outro')",
    )
      .bind(outro, lar.bankItemId)
      .run();
    const fatura = (id: string, cartao: string, fecha: string) =>
      env.DB.prepare(
        "INSERT INTO bills (id, card_id, closes_on, due_on, status, cycle_key) VALUES (?, ?, ?, NULL, 'fechada', '2026-10')",
      ).bind(id, cartao, fecha);
    await env.DB.batch([
      fatura("b1", lar.cardId, "2026-10-28"),
      fatura("b2", outro, "2026-10-20"),
      fatura("b3", lar.cardId, "2026-09-28"),
    ]);
    const inicio = await lerInicio(lar);
    expect(inicio.closings).toEqual([
      { cardId: outro, label: "[TEST] Banco · final 9999", closesOn: "2026-10-20" },
      { cardId: lar.cardId, label: "[TEST] Banco · final 1234", closesOn: "2026-10-28" },
    ]);
    expect(inicio.hasBanks).toBe(true);
  });

  it("banco que falhou e última atualização", async () => {
    const lar = await criarLar();
    await ciclos(lar);
    await env.DB.batch([
      env.DB.prepare("UPDATE bank_items SET last_sync_at = '2026-11-10T09:12:00.000Z' WHERE id = ?").bind(
        lar.bankItemId,
      ),
      env.DB.prepare(
        `INSERT INTO sync_runs (id, bank_item_id, kind, started_at, finished_at, status, error_code)
         VALUES ('r1', ?, 'diaria', '2026-11-10T09:00:00.000Z', '2026-11-10T09:01:00.000Z', 'instavel', 'banco_instavel')`,
      ).bind(lar.bankItemId),
    ]);
    const inicio = await lerInicio(lar);
    expect(inicio.failedBanks).toEqual([{ id: lar.bankItemId, name: "[TEST] Banco" }]);
    expect(inicio.lastSync).toEqual({ at: "2026-11-10T09:12:00.000Z", banks: ["[TEST] Banco"] });
  });

  // Cenário: fatura aberta (ciclo 2026-10) com "LOJA 02/03" e a fatura do próximo ciclo (2026-11). Valores com resto
  // da divisão (33,33 na base; o banco manda 33,34 na parcela 3/3). As descrições levam a marca da parcela, como as reais.
  async function cenarioDeParcela() {
    const lar = await criarLar();
    await ciclos(lar);
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO bills (id, card_id, closes_on, due_on, status, cycle_key) VALUES ('aberta', ?, '2026-10-20', NULL, 'aberta', '2026-10')",
      ).bind(lar.cardId),
      env.DB.prepare(
        "INSERT INTO bills (id, card_id, closes_on, due_on, status, cycle_key) VALUES ('prox', ?, '2026-11-20', NULL, 'futura', '2026-11')",
      ).bind(lar.cardId),
    ]);
    const compra = async (
      id: string,
      descricao: string,
      fatura: string,
      ciclo: string,
      data: string,
      valor: number,
      parcela?: [number, number],
      oculto = false,
    ) => {
      await inserirTransacao(lar, {
        id,
        na: "cartao",
        movement: "compra",
        amountCents: -valor,
        descricao,
        localDate: data,
      });
      await env.DB.prepare(
        "UPDATE transactions SET bill_id = ?, cycle_key = ?, installment_number = ?, installment_total = ?, hidden = ? WHERE id = ?",
      )
        .bind(fatura, ciclo, parcela?.[0] ?? null, parcela?.[1] ?? null, oculto ? 1 : 0, id)
        .run();
    };
    await compra("p2", "[TEST] LOJA 02/03", "aberta", "2026-10", "2026-10-15", 3_333, [2, 3]);
    await compra("avulsa", "[TEST] Padaria", "prox", "2026-11", "2026-11-02", 5_000);
    return { lar, compra };
  }

  it("próximo ciclo: soma as faturas dele e a parcela projetada", async () => {
    const { lar } = await cenarioDeParcela();
    expect((await lerInicio(lar)).nextCycle).toEqual({
      key: "2026-11",
      startsOn: "2026-11-11",
      endsOn: "2026-12-10",
      committedCents: 8_333,
    });
  });

  it("próximo ciclo: a parcela que o banco já mandou (nome com outra marca, valor com resto) soma uma vez só", async () => {
    const { lar, compra } = await cenarioDeParcela();
    await compra("p3", "[TEST] LOJA 03/03", "prox", "2026-11", "2026-11-15", 3_334, [3, 3]);
    expect((await lerInicio(lar)).nextCycle.committedCents).toBe(8_334);
  });

  it("próximo ciclo: a parcela mandada e oculta não soma e não volta pela projeção", async () => {
    const { lar, compra } = await cenarioDeParcela();
    await compra("p3", "[TEST] LOJA 03/03", "prox", "2026-11", "2026-11-15", 3_334, [3, 3], true);
    expect((await lerInicio(lar)).nextCycle.committedCents).toBe(5_000);
  });

  it("outro lar não enxerga nada deste", async () => {
    const lar = await criarLar();
    await ciclos(lar);
    await gastar(lar, { valor: 7_000 });
    const outro = await criarOutroLar();
    const resposta = await callApi(appDoLar(outro), "GET", "/api/home");
    const corpo = RespostaDoInicioSchema.parse(await resposta.json());
    expect(corpo.categories).toEqual([]);
    expect(corpo.hasBanks).toBe(false);
  });
});
