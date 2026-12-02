import { env } from "cloudflare:test";
import type { Hono } from "hono";
import { beforeEach, describe, expect, it } from "vitest";
import {
  type PixDoMes,
  PixDoMesSchema,
  type RelatorioDoCiclo,
  RelatorioDoCicloSchema,
} from "../../../src/shared/api/reports";
import { createApp } from "../../../src/worker/app";
import { ensureCalendar } from "../../../src/worker/cycle/calendar";
import { createDb } from "../../../src/worker/db/client";
import { newMeter } from "../../../src/worker/db/metered-d1";
import type { AppEnv } from "../../../src/worker/env";
import { aquecerOPortao, callApi, semearPronto } from "../helpers/app";
import { AGORA, criarLar, criarOutroLar, type Lar } from "../helpers/regras";

// Pix do mês (TASK-1003): GET /api/reports/:cycleKey/pix. Tudo [TEST]. Hoje é 10/11/2026: o ciclo 2026-10 está em
// andamento; o 2026-09 é o último fechado.

beforeEach(async () => {
  await semearPronto(env.DB);
  await aquecerOPortao(createApp({}));
});

const appDoLar = (lar: { householdId: string; memberId: string }): Hono<AppEnv> =>
  createApp({ resolveSession: async () => lar, agora: () => new Date(AGORA) });

const lerPix = async (lar: Lar, caminho: string): Promise<PixDoMes> =>
  PixDoMesSchema.parse(await (await callApi(appDoLar(lar), "GET", `/api/reports/${caminho}/pix`)).json());
const lerRelatorio = async (lar: Lar, chave: string): Promise<RelatorioDoCiclo> =>
  RelatorioDoCicloSchema.parse(await (await callApi(appDoLar(lar), "GET", `/api/reports/${chave}`)).json());

type Semente = {
  ciclo: string;
  cents: number;
  dia?: string;
  movement?: string;
  tipo?: string | null;
  categoria?: string | null;
  oculta?: boolean;
  aceita?: boolean;
  contraparte?: string;
};
let seq = 0;

async function tx(lar: Lar, s: Semente): Promise<string> {
  seq += 1;
  const id = `[TEST] pix-${seq}`;
  const dia = s.dia ?? `${s.ciclo}-15`;
  await env.DB.prepare(
    `INSERT INTO transactions (id, household_id, external_id, bank_item_id, account_id, card_id, movement, occurred_at,
       local_date, amount_cents, original_description, counterparty_name, cycle_key, spend_type, category_id, hidden,
       card_would_accept, categorized_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      lar.householdId,
      `[TEST] ext-${id}`,
      lar.bankItemId,
      lar.accountId,
      s.movement ?? "pix_enviado",
      `${dia}T12:00:00.000Z`,
      dia,
      s.cents,
      `[TEST] ${id}`,
      s.contraparte ?? null,
      s.ciclo,
      s.tipo === undefined ? "prazeres" : s.tipo,
      s.categoria ?? null,
      s.oculta ? 1 : 0,
      s.aceita === undefined ? null : s.aceita ? 1 : 0,
      AGORA,
      AGORA,
    )
    .run();
  return id;
}

const calendario = (lar: Lar) =>
  ensureCalendar(createDb(env.DB, newMeter()), lar.householdId, "2026-01-01", "2026-11-30");

const categoriaMercado = (lar: Lar) =>
  env.DB.prepare(
    "INSERT INTO categories (id, household_id, name, color, parent_id, default_spend_type, sort) VALUES ('[TEST] cat-mercado', ?, 'Mercado', '#000000', NULL, NULL, 99)",
  )
    .bind(lar.householdId)
    .run();

describe("GET /api/reports/:cycleKey/pix", () => {
  it("cenário 1: setembro, 21 Pix somando 2.200,00, 6 aceitando cartão, um oculto entre 200,00 e 160,00", async () => {
    const lar = await criarLar();
    await calendario(lar);
    for (const c of [21000, 16000, 11000, 9500, 7000, 4500]) {
      await tx(lar, { ciclo: "2026-09", cents: -c, aceita: true });
    }
    // 15 que não aceitavam cartão: 200,00, 140,00 e 13 de 90,00 = 1.510,00
    await tx(lar, { ciclo: "2026-09", cents: -20000 });
    await tx(lar, { ciclo: "2026-09", cents: -14000 });
    for (let i = 0; i < 13; i += 1) await tx(lar, { ciclo: "2026-09", cents: -9000 });
    const oculto = await tx(lar, { ciclo: "2026-09", cents: -18000, oculta: true, aceita: true });

    const p = await lerPix(lar, "2026-09");
    expect(p.cycle).toEqual({ key: "2026-09", startsOn: "2026-09-11", endsOn: "2026-10-10", closed: true });
    expect(p).toMatchObject({ totalCents: 220000, count: 21, cardWouldAcceptCents: 69000, hiddenCount: 1 });
    expect(p.items).toHaveLength(22);
    const valores = p.items.map((i) => i.amountCents);
    expect(valores).toEqual([...valores].sort((a, b) => a - b));
    expect(valores.slice(0, 4)).toEqual([-21000, -20000, -18000, -16000]);
    expect(p.items[2]).toMatchObject({ id: oculto, hidden: true });
    expect(p.items.filter((i) => i.hidden)).toHaveLength(1);
  });

  it("cenário 2: empate de valor, do mais recente para o mais antigo", async () => {
    const lar = await criarLar();
    await calendario(lar);
    for (const dia of ["2026-09-12", "2026-09-30", "2026-09-20", "2026-10-05"]) {
      await tx(lar, { ciclo: "2026-09", cents: -20000, dia });
    }
    const p = await lerPix(lar, "2026-09");
    expect(p.items.map((i) => i.localDate)).toEqual(["2026-10-05", "2026-09-30", "2026-09-20", "2026-09-12"]);
  });

  it("nome, categoria e aceita cartão da linha", async () => {
    const lar = await criarLar();
    await calendario(lar);
    await categoriaMercado(lar);
    await tx(lar, {
      ciclo: "2026-09",
      cents: -21000,
      aceita: true,
      categoria: "[TEST] cat-mercado",
      contraparte: "Mercado do bairro",
    });
    await tx(lar, { ciclo: "2026-09", cents: -1000 });
    const [a, b] = (await lerPix(lar, "2026-09")).items;
    expect(a).toMatchObject({
      name: "Pix para Mercado do bairro",
      categoryName: "Mercado",
      cardWouldAccept: true,
    });
    expect(b).toMatchObject({ categoryName: null, cardWouldAccept: false });
  });

  it("cenário 4: o ciclo atual mostra os Pix até agora, em aberto", async () => {
    const lar = await criarLar();
    await calendario(lar);
    await tx(lar, { ciclo: "2026-10", cents: -3000, dia: "2026-10-20" });
    const p = await lerPix(lar, "2026-10");
    expect(p.cycle).toMatchObject({ key: "2026-10", startsOn: "2026-10-11", closed: false });
    expect(p.count).toBe(1);
  });

  it("cenário 5: ciclo com transações e sem Pix devolve zeros e lista vazia", async () => {
    const lar = await criarLar();
    await calendario(lar);
    await tx(lar, { ciclo: "2026-09", cents: -3000, movement: "boleto" });
    expect(await lerPix(lar, "2026-09")).toMatchObject({
      totalCents: 0,
      count: 0,
      cardWouldAcceptCents: 0,
      hiddenCount: 0,
      items: [],
    });
  });

  it("Metas, Investimentos, removido, outros movimentos e entradas ficam fora", async () => {
    const lar = await criarLar();
    await calendario(lar);
    await tx(lar, { ciclo: "2026-09", cents: -1000 });
    await tx(lar, { ciclo: "2026-09", cents: -2000, tipo: "investimentos" });
    await tx(lar, { ciclo: "2026-09", cents: -3000, tipo: "metas" });
    await tx(lar, { ciclo: "2026-09", cents: -4000, movement: "ted_enviada" });
    await tx(lar, { ciclo: "2026-09", cents: 5000, movement: "pix_recebido" });
    const removido = await tx(lar, { ciclo: "2026-09", cents: -6000 });
    await env.DB.prepare("UPDATE transactions SET removed_at = ? WHERE id = ?").bind(AGORA, removido).run();
    const p = await lerPix(lar, "2026-09");
    expect(p.items.map((i) => i.amountCents)).toEqual([-1000]);
    expect(p).toMatchObject({ count: 1, totalCents: 1000 });
  });

  it("cenário 6: total e quantidade iguais aos do cartão de canais do relatório, e a prévia é o começo da lista", async () => {
    const lar = await criarLar();
    await calendario(lar);
    for (let i = 0; i < 9; i += 1) {
      await tx(lar, { ciclo: "2026-09", cents: -(1234 + i * 77), aceita: i % 2 === 0 });
    }
    await tx(lar, { ciclo: "2026-09", cents: -18000, oculta: true });
    await tx(lar, { ciclo: "2026-09", cents: -9000, tipo: "investimentos" });
    const p = await lerPix(lar, "2026-09");
    const r = await lerRelatorio(lar, "2026-09");
    expect(p.totalCents).toBe(r.channels.pixCents);
    expect(p.count).toBe(r.channels.pixCount);
    expect(r.topPix.map((i) => i.id)).toEqual(
      p.items
        .filter((i) => !i.hidden)
        .slice(0, 5)
        .map((i) => i.id),
    );
  });

  it("latest é o último fechado", async () => {
    const lar = await criarLar();
    await calendario(lar);
    await tx(lar, { ciclo: "2026-08", cents: -1000 });
    await tx(lar, { ciclo: "2026-09", cents: -2000 });
    await tx(lar, { ciclo: "2026-10", cents: -3000 });
    expect((await lerPix(lar, "latest")).cycle.key).toBe("2026-09");
  });

  it("cenário 9: inexistente, futuro, sem transação, outro lar e sem sessão", async () => {
    const lar = await criarLar();
    await calendario(lar);
    await tx(lar, { ciclo: "2026-09", cents: -1000 });
    for (const chave of ["2026-11", "2026-07", "1999-01", "abc"]) {
      const res = await callApi(appDoLar(lar), "GET", `/api/reports/${chave}/pix`);
      expect(res.status).toBe(404);
      expect(await res.json()).toMatchObject({ error: "ciclo_indisponivel" });
    }
    const outro = await criarOutroLar();
    expect((await callApi(appDoLar(outro), "GET", "/api/reports/2026-09/pix")).status).toBe(404);
    expect((await callApi(appDoLar(outro), "GET", "/api/reports/latest/pix")).status).toBe(404);
    expect((await callApi(createApp({}), "GET", "/api/reports/2026-09/pix")).status).toBe(401);
  });
});
