import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/worker/app";
import { createDb } from "../../src/worker/db/client";
import { newMeter } from "../../src/worker/db/metered-d1";
import { loadIncomeEntries } from "../../src/worker/income/entries";
import { aquecerOPortao, semearPronto } from "./helpers/app";
import { appDoLar, chamar, criarPix, prepararCiclos } from "./helpers/pix-recebido";
import { criarLar, criarOutroLar, inserirTransacao, type Lar } from "./helpers/regras";

// Entradas do ciclo na tela Renda (TASK-0904). Hoje é 10/11/2026, ciclo 2026-10 (início 11/10); o anterior é 2026-09.
// Dados [TEST].

let lar: Lar;
const CAMINHO = "/api/cycle/income/entries";

beforeEach(async () => {
  await semearPronto(env.DB);
  await aquecerOPortao(createApp({}));
  lar = await criarLar();
  await prepararCiclos(lar);
});

const noCiclo = (id: string, ciclo: string, extras = "") =>
  env.DB.prepare(`UPDATE transactions SET cycle_key = ?${extras} WHERE id = ?`).bind(ciclo, id).run();

describe("GET /api/cycle/income/entries", () => {
  it("pendentes: conta as do ciclo, devolve a mais recente e deixa de fora outro ciclo (cenários 3 e 11)", async () => {
    await criarPix(lar, 150_000, "[TEST] Antiga", { dia: "2026-10-12" });
    await criarPix(lar, 90_000, "[TEST] Mais nova", { dia: "2026-10-22" });
    await criarPix(lar, 70_000, "[TEST] Meio", { dia: "2026-10-15" });
    const doOutroCiclo = await criarPix(lar, 50_000, "[TEST] Ciclo anterior", { dia: "2026-09-20" });
    await noCiclo(doOutroCiclo, "2026-09");

    const { status, corpo } = await chamar(appDoLar(lar), "GET", CAMINHO);
    expect(status).toBe(200);
    expect(corpo.cycleKey).toBe("2026-10");
    expect(corpo.pending.count).toBe(3);
    expect(corpo.pending.first).toMatchObject({
      movement: "pix_recebido",
      amountCents: 90_000,
      localDate: "2026-10-22",
      counterpartyName: "[TEST] Mais nova",
      institutionName: "[TEST] Banco",
    });

    const anterior = await chamar(appDoLar(lar), "GET", `${CAMINHO}?cycleKey=2026-09`);
    expect(anterior.corpo.pending.count).toBe(1);
  });

  it("pendentes: já classificada, oculta, removida, saída e sem ciclo ficam de fora", async () => {
    const classificada = await criarPix(lar, 10_000, "[TEST] Classificada");
    await env.DB.prepare("UPDATE transactions SET income_kind = 'variavel' WHERE id = ?")
      .bind(classificada)
      .run();
    const oculta = await criarPix(lar, 20_000, "[TEST] Oculta");
    await env.DB.prepare("UPDATE transactions SET hidden = 1 WHERE id = ?").bind(oculta).run();
    const removida = await criarPix(lar, 30_000, "[TEST] Removida");
    await env.DB.prepare("UPDATE transactions SET removed_at = '2026-11-01T00:00:00.000Z' WHERE id = ?")
      .bind(removida)
      .run();
    const categorizada = await criarPix(lar, 40_000, "[TEST] Categorizada");
    await env.DB.prepare("UPDATE transactions SET categorized_at = '2026-11-01T00:00:00.000Z' WHERE id = ?")
      .bind(categorizada)
      .run();
    await criarPix(lar, -5_000, "[TEST] Saída", { movement: "pix_enviado" });
    const semCiclo = await criarPix(lar, 60_000, "[TEST] Sem ciclo");
    await env.DB.prepare("UPDATE transactions SET cycle_key = NULL WHERE id = ?").bind(semCiclo).run();

    const { corpo } = await chamar(appDoLar(lar), "GET", CAMINHO);
    expect(corpo.pending).toEqual({ count: 0, first: null });
  });

  it("variável: inclui rendimento sem income_kind e variavel; reembolsos vão à parte, ocultos", async () => {
    const venda = await criarPix(lar, 12_000, "[TEST] Pedro", { dia: "2026-10-18" });
    await env.DB.prepare(
      "UPDATE transactions SET income_kind = 'variavel', income_subtype = 'venda', custom_name = '[TEST] Venda' WHERE id = ?",
    )
      .bind(venda)
      .run();
    const rendimento = await inserirTransacao(lar, {
      movement: "rendimento",
      amountCents: 8_640,
      descricao: "[TEST] Rendimento",
      localDate: "2026-10-14",
    });
    await noCiclo(rendimento, "2026-10");
    const reembolso = await criarPix(lar, 25_000, "[TEST] Mariana", { dia: "2026-10-20" });
    await env.DB.prepare(
      "UPDATE transactions SET hidden = 1, hidden_reason = 'reembolso_terceiros', income_kind = 'variavel' WHERE id = ?",
    )
      .bind(reembolso)
      .run();
    const salario = await criarPix(lar, 500_000, "[TEST] Salário");
    await env.DB.prepare("UPDATE transactions SET income_kind = 'parte_salario' WHERE id = ?")
      .bind(salario)
      .run();

    const { corpo } = await chamar(appDoLar(lar), "GET", CAMINHO);
    expect(corpo.variable.map((v: { transactionId: string }) => v.transactionId)).toEqual([
      rendimento,
      venda,
    ]);
    expect(corpo.variable[0]).toMatchObject({ movement: "rendimento", hidden: false, incomeSubtype: null });
    expect(corpo.variable[1]).toMatchObject({
      incomeSubtype: "venda",
      customName: "[TEST] Venda",
      hidden: false,
    });
    expect(corpo.reimbursements).toHaveLength(1);
    expect(corpo.reimbursements[0]).toMatchObject({
      transactionId: reembolso,
      amountCents: 25_000,
      hidden: true,
    });
  });

  it("422 para ciclo inválido, 404 para ciclo que o lar não tem", async () => {
    const invalido = await chamar(appDoLar(lar), "GET", `${CAMINHO}?cycleKey=2026-13`);
    expect(invalido.status).toBe(422);
    expect(invalido.corpo.fields.cycleKey).toBeTruthy();
    const inexistente = await chamar(appDoLar(lar), "GET", `${CAMINHO}?cycleKey=2020-01`);
    expect(inexistente.status).toBe(404);
  });

  it("outro lar não vê nada do lar A (cenário 12)", async () => {
    await criarPix(lar, 150_000, "[TEST] Do lar A");
    const lh = await criarOutroLar();
    await prepararCiclosDoOutro(lh.householdId);
    const { status, corpo } = await chamar(appDoLar(lh), "GET", CAMINHO);
    expect(status).toBe(200);
    expect(corpo.pending.count).toBe(0);
    expect(corpo.variable).toEqual([]);
    expect(corpo.reimbursements).toEqual([]);
    const semSessao = await chamar(createApp({ agora: () => new Date() }), "GET", CAMINHO);
    expect(semSessao.status).toBe(401);
  });

  it("a leitura das entradas é uma chamada ao D1 (um lote)", async () => {
    await criarPix(lar, 150_000, "[TEST] Uma");
    const medidor = newMeter();
    const db = createDb(env.DB, medidor);
    const entradas = await loadIncomeEntries(db, lar.householdId, "2026-10");
    expect(entradas?.pending.count).toBe(1);
    expect(medidor.calls).toBe(1);
  });
});

async function prepararCiclosDoOutro(householdId: string): Promise<void> {
  const { ensureCalendar } = await import("../../src/worker/cycle/calendar");
  await ensureCalendar(createDb(env.DB, newMeter()), householdId, "2026-09-01", "2026-11-30");
}
