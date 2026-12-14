import { env } from "cloudflare:test";
import type { Hono } from "hono";
import { beforeEach, describe, expect, it } from "vitest";
import { type Gastos, GastosSchema, RelatorioDoCicloSchema } from "../../../src/shared/api/reports";
import { createApp } from "../../../src/worker/app";
import { ensureCalendar } from "../../../src/worker/cycle/calendar";
import { createDb } from "../../../src/worker/db/client";
import { newMeter } from "../../../src/worker/db/metered-d1";
import type { AppEnv } from "../../../src/worker/env";
import { aquecerOPortao, callApi, semearPronto } from "../helpers/app";
import { AGORA, categoriaDoLar, criarLar, criarOutroLar, type Lar } from "../helpers/regras";

// Gastos do ciclo com filtros (TASK-0217): GET /api/reports/:cycleKey/gastos. Tudo [TEST]. Hoje é 10/11/2026: o ciclo
// 2026-10 está em andamento; o 2026-09 é o último fechado.

beforeEach(async () => {
  await semearPronto(env.DB);
  await aquecerOPortao(createApp({}));
});

const appDoLar = (lar: { householdId: string; memberId: string }): Hono<AppEnv> =>
  createApp({ resolveSession: async () => lar, agora: () => new Date(AGORA) });

const ler = async (lar: Lar, caminho: string): Promise<Gastos> => {
  const res = await callApi(appDoLar(lar), "GET", `/api/reports/${caminho}`);
  expect(res.status).toBe(200);
  return GastosSchema.parse(await res.json());
};

type Semente = {
  ciclo: string;
  cents: number;
  movement?: string;
  tipo?: string | null;
  categoria?: string | null;
  cartao?: boolean;
  oculta?: boolean;
};
let seq = 0;

async function tx(lar: Lar, s: Semente): Promise<string> {
  seq += 1;
  const id = `[TEST] gasto-${seq}`;
  const dia = `${s.ciclo}-${String(11 + (seq % 15)).padStart(2, "0")}`;
  await env.DB.prepare(
    `INSERT INTO transactions (id, household_id, external_id, bank_item_id, account_id, card_id, movement, occurred_at,
       local_date, amount_cents, original_description, cycle_key, spend_type, category_id, hidden, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      lar.householdId,
      `[TEST] ext-${id}`,
      lar.bankItemId,
      s.cartao ? null : lar.accountId,
      s.cartao ? lar.cardId : null,
      s.movement ?? (s.cartao ? "compra" : "pix_enviado"),
      `${dia}T12:00:00.000Z`,
      dia,
      s.cents,
      `[TEST] ${id}`,
      s.ciclo,
      s.tipo === undefined ? "prazeres" : s.tipo,
      s.categoria ?? null,
      s.oculta ? 1 : 0,
      AGORA,
    )
    .run();
  return id;
}

const calendario = (lar: Lar) =>
  ensureCalendar(createDb(env.DB, newMeter()), lar.householdId, "2026-01-01", "2026-11-30");

describe("GET /api/reports/:cycleKey/gastos", () => {
  it("sem filtro: cartão e conta juntos, estorno abatendo; oculto, removido, Investimentos e entradas ficam fora", async () => {
    const lar = await criarLar();
    await calendario(lar);
    await tx(lar, { ciclo: "2026-09", cents: -1000, cartao: true });
    await tx(lar, { ciclo: "2026-09", cents: 200, cartao: true, movement: "estorno" });
    await tx(lar, { ciclo: "2026-09", cents: -3000 });
    await tx(lar, { ciclo: "2026-09", cents: -4000, movement: "boleto", tipo: "metas" });
    await tx(lar, { ciclo: "2026-09", cents: -9000, oculta: true });
    await tx(lar, { ciclo: "2026-09", cents: -8000, tipo: "investimentos" });
    await tx(lar, { ciclo: "2026-09", cents: 5000, movement: "pix_recebido" });
    const removido = await tx(lar, { ciclo: "2026-09", cents: -6000 });
    await env.DB.prepare("UPDATE transactions SET removed_at = ? WHERE id = ?").bind(AGORA, removido).run();

    const g = await ler(lar, "2026-09/gastos");
    expect(g).toMatchObject({
      totalCents: 7800,
      count: 4,
      filters: { type: null, categoryId: null, cardId: null },
    });
    expect(g.items.map((i) => i.amountCents).sort((a, b) => a - b)).toEqual([-4000, -3000, -1000, 200]);
    const doCartao = g.items.find((i) => i.amountCents === -1000);
    expect(doCartao?.channel).toBe("[TEST] Banco final 1234");
    expect(doCartao?.detailPath).toMatch(/^\/compras\//);
    const pix = g.items.find((i) => i.amountCents === -3000);
    expect(pix?.channel).toBe("Pix · [TEST] Banco");
    expect(pix?.detailPath).toMatch(/^\/pix\//);
    expect(g.options.cards).toEqual([{ id: lar.cardId, label: "[TEST] Banco final 1234" }]);
  });

  it("o total de cada tipo é o número do bloco Tipos de gasto do relatório", async () => {
    const lar = await criarLar();
    await calendario(lar);
    await tx(lar, { ciclo: "2026-09", cents: -1000, cartao: true, tipo: "educacao" });
    await tx(lar, { ciclo: "2026-09", cents: -2500, tipo: "educacao" });
    await tx(lar, { ciclo: "2026-09", cents: -700, cartao: true, tipo: null });
    await tx(lar, { ciclo: "2026-09", cents: -300, cartao: true, tipo: "extras" });
    const relatorio = RelatorioDoCicloSchema.parse(
      await (await callApi(appDoLar(lar), "GET", "/api/reports/2026-09")).json(),
    );
    for (const tipo of relatorio.spendTypes.filter((t) => t.type !== "investimentos")) {
      const g = await ler(lar, `2026-09/gastos?tipo=${tipo.type}`);
      expect(g.totalCents, tipo.type).toBe(tipo.amountCents);
      expect(g.items.every((i) => i.spendType === tipo.type)).toBe(true);
    }
  });

  it("filtro de cartão, de conta e de categoria (a mãe pega as filhas), e os filtros juntos", async () => {
    const lar = await criarLar();
    await calendario(lar);
    const filha = "[TEST] cat-filha";
    await env.DB.prepare(
      "INSERT INTO categories (id, household_id, name, color, parent_id, default_spend_type, sort) VALUES (?, ?, '[TEST] Filha', '#000000', ?, NULL, 99)",
    )
      .bind(filha, lar.householdId, categoriaDoLar(lar, "lazer"))
      .run();
    await tx(lar, { ciclo: "2026-09", cents: -1000, cartao: true, categoria: categoriaDoLar(lar, "lazer") });
    await tx(lar, { ciclo: "2026-09", cents: -2000, cartao: true, categoria: filha, tipo: "conforto" });
    await tx(lar, { ciclo: "2026-09", cents: -3000, categoria: filha });
    await tx(lar, { ciclo: "2026-09", cents: -4000, categoria: categoriaDoLar(lar, "mercado") });

    expect((await ler(lar, `2026-09/gastos?cartao=${lar.cardId}`)).totalCents).toBe(3000);
    expect((await ler(lar, "2026-09/gastos?cartao=conta")).totalCents).toBe(7000);
    const lazer = categoriaDoLar(lar, "lazer");
    expect((await ler(lar, `2026-09/gastos?categoria=${encodeURIComponent(lazer)}`)).totalCents).toBe(6000);
    expect((await ler(lar, `2026-09/gastos?categoria=${encodeURIComponent(filha)}`)).totalCents).toBe(5000);
    const juntos = await ler(
      lar,
      `2026-09/gastos?categoria=${encodeURIComponent(lazer)}&cartao=${lar.cardId}&tipo=conforto`,
    );
    expect(juntos).toMatchObject({ totalCents: 2000, count: 1 });
    expect(juntos.filters).toEqual({ type: "conforto", categoryId: lazer, cardId: lar.cardId });
    expect(juntos.options.categories.find((c) => c.id === filha)?.parentName).toBe("Lazer");

    // Arquivada: some das opções em mês sem gasto dela, aparece no mês em que tem.
    await env.DB.prepare("UPDATE categories SET archived_at = ? WHERE id = ?").bind(AGORA, filha).run();
    await tx(lar, { ciclo: "2026-08", cents: -100 });
    expect((await ler(lar, "2026-09/gastos")).options.categories.some((c) => c.id === filha)).toBe(true);
    expect((await ler(lar, "2026-08/gastos")).options.categories.some((c) => c.id === filha)).toBe(false);
  });

  it("atual é o ciclo em andamento; vizinhos só entre ciclos com gasto, sem o futuro", async () => {
    const lar = await criarLar();
    await calendario(lar);
    await tx(lar, { ciclo: "2026-07", cents: -1000 });
    await tx(lar, { ciclo: "2026-09", cents: -2000 });
    await tx(lar, { ciclo: "2026-10", cents: -3000 });
    const atual = await ler(lar, "atual/gastos");
    expect(atual.cycle).toMatchObject({ key: "2026-10", closed: false });
    expect(atual).toMatchObject({ prevCycleKey: "2026-09", nextCycleKey: null, totalCents: 3000 });
    expect(await ler(lar, "2026-09/gastos")).toMatchObject({
      prevCycleKey: "2026-07",
      nextCycleKey: "2026-10",
    });
  });

  it("ciclo inexistente, futuro, sem transação, tipo inválido, outro lar e sem sessão", async () => {
    const lar = await criarLar();
    await calendario(lar);
    await tx(lar, { ciclo: "2026-09", cents: -1000 });
    for (const caminho of [
      "2026-11/gastos",
      "2026-08/gastos",
      "abc/gastos",
      "2026-09/gastos?tipo=investimentos",
      "2026-09/gastos?tipo=xyz",
    ]) {
      const res = await callApi(appDoLar(lar), "GET", `/api/reports/${caminho}`);
      expect(res.status, caminho).toBe(404);
    }
    const outro = await criarOutroLar();
    expect((await callApi(appDoLar(outro), "GET", "/api/reports/2026-09/gastos")).status).toBe(404);
    const deOutro = await ler(lar, "2026-09/gastos?cartao=%5BTEST%5D%20cartao-de-fora");
    expect(deOutro.count).toBe(0);
    expect((await callApi(createApp({}), "GET", "/api/reports/2026-09/gastos")).status).toBe(401);
  });
});
