import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { TAREFAS_DO_CRON } from "../../../src/worker/cron/despachante";
import { ensureCalendar } from "../../../src/worker/cycle/calendar";
import { createDb } from "../../../src/worker/db/client";
import { newMeter } from "../../../src/worker/db/metered-d1";
import type { Env } from "../../../src/worker/env";
import { criarLar, criarOutroLar, inserirTransacao, type Lar } from "../helpers/regras";

// A tarefa leve fotografia-do-ciclo do despachante (TASK-0803), executada de verdade. Tudo [TEST]. O ciclo de hoje é o
// 2026-10 e o anterior, o 2026-09.

const DIA_2 = new Date("2026-10-12T15:00:00.000Z");
const banco = () => createDb(env.DB, newMeter());
const tarefa = TAREFAS_DO_CRON.find((t) => t.nome === "fotografia-do-ciclo");

const ciclo = (lar: string) =>
  env.DB.prepare(
    "SELECT prev_income_cents, spend_limit_cents, target_computed_on FROM cycles WHERE household_id = ? AND key = '2026-10'",
  )
    .bind(lar)
    .first<Record<string, number | string | null>>();

async function larComCalendario(): Promise<Lar> {
  const lar = await criarLar();
  await ensureCalendar(banco(), lar.householdId, "2026-09-15", "2026-10-31");
  return lar;
}

describe("tarefa fotografia-do-ciclo", () => {
  it("grava a fotografia do lar", async () => {
    const lar = await larComCalendario();
    const id = await inserirTransacao(lar, {
      movement: "pix_recebido",
      amountCents: 1000000,
      descricao: "[TEST] Venda",
      localDate: "2026-09-20",
      incomeKind: "variavel",
    });
    await env.DB.prepare("UPDATE transactions SET cycle_key = '2026-09' WHERE id = ?").bind(id).run();
    expect(tarefa).toBeDefined();
    await tarefa?.executar(env as unknown as Env, DIA_2, banco());
    expect(await ciclo(lar.householdId)).toMatchObject({
      prev_income_cents: 1000000,
      spend_limit_cents: 650000,
      target_computed_on: "2026-10-12",
    });
  });

  it("a falha do primeiro lar não deixa o seguinte sem fotografia", async () => {
    const a = await larComCalendario();
    const b = await criarOutroLar();
    await ensureCalendar(banco(), b.householdId, "2026-09-15", "2026-10-31");
    const ordem = await env.DB.prepare("SELECT id FROM households").all<{ id: string }>();
    const [primeiro, segundo] = ordem.results.map((l) => l.id);
    expect(new Set([primeiro, segundo])).toEqual(new Set([a.householdId, b.householdId]));
    // O gatilho quebra só a escrita do primeiro lar e é apagado no fim, para não vazar para outros testes.
    await env.DB.prepare(
      `CREATE TRIGGER teste_fotografia_quebra BEFORE UPDATE ON cycles WHEN NEW.household_id = '${primeiro}'
       BEGIN SELECT RAISE(ABORT, '[TEST] quebra'); END`,
    ).run();
    try {
      await tarefa?.executar(env as unknown as Env, DIA_2, banco());
    } finally {
      await env.DB.prepare("DROP TRIGGER teste_fotografia_quebra").run();
    }
    expect((await ciclo(primeiro as string))?.target_computed_on).toBeNull();
    expect((await ciclo(segundo as string))?.target_computed_on).toBe("2026-10-12");
  });
});
