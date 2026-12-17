import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { ensureCalendar } from "../../../src/worker/cycle/calendar";
import { ensureCycleSnapshot } from "../../../src/worker/cycle/snapshot";
import { createDb, type Db } from "../../../src/worker/db/client";
import { type Meter, newMeter } from "../../../src/worker/db/metered-d1";
import { computeCycleIncome } from "../../../src/worker/income/cycle-income";
import { criarLar, criarOutroLar, inserirTransacao, type Lar, receberSalario } from "../helpers/regras";

// Fotografia do ciclo (TASK-0803), D1 local, tudo [TEST], relógio injetado. O ciclo de hoje é o 2026-10 (11/10 a
// 10/11, 31 dias) e o anterior é o 2026-09. O lar nasce com 35/10/5/5/10/10, então o limite é 65% do salário anterior.

const DIA_1_MADRUGADA = new Date("2026-10-11T06:00:00.000Z"); // 03:00 em São Paulo
const DIA_1_MEIO_DIA = new Date("2026-10-11T15:00:00.000Z"); // 12:00 em São Paulo
const DIA_2 = new Date("2026-10-12T15:00:00.000Z");
const DIA_3 = new Date("2026-10-13T15:00:00.000Z");
const DIA_13 = new Date("2026-10-24T15:00:00.000Z");

const comMedidor = (medidor: Meter = newMeter()) => createDb(env.DB, medidor);

async function lerCiclo(lar: { householdId: string }, chave = "2026-10") {
  return env.DB.prepare(
    `SELECT prev_income_cents, spend_limit_cents, recurring_cents, daily_target_cents, target_computed_on,
       pct_fixed, pct_comfort, pct_education, pct_extras, pct_goals, pct_pleasures, income_snapshot_json
     FROM cycles WHERE household_id = ? AND key = ?`,
  )
    .bind(lar.householdId, chave)
    .first<Record<string, number | string | null>>();
}

// Calendário até o ciclo de hoje e um salário recebido no ciclo anterior.
async function prepararLar(rendaAnteriorCents: number | null): Promise<Lar> {
  const lar = await criarLar();
  await ensureCalendar(comMedidor(), lar.householdId, "2026-09-15", "2026-10-31");
  if (rendaAnteriorCents !== null) await receberSalario(lar, rendaAnteriorCents);
  return lar;
}

async function criarConta(
  lar: Lar,
  nome: string,
  valor: number,
  tipo: string | null,
  forma = "boleto",
): Promise<string> {
  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO fixed_bills (id, household_id, name, amount_cents, due_day, payment_method, source, spend_type)
     VALUES (?, ?, ?, ?, 18, ?, 'manual', ?)`,
  )
    .bind(id, lar.householdId, nome, valor, forma, tipo)
    .run();
  return id;
}

async function execucaoTerminada(lar: Lar, iniciadaEm: string): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO sync_runs (id, bank_item_id, kind, started_at, finished_at, status)
     VALUES (?, ?, 'diaria', ?, ?, 'ok')`,
  )
    .bind(crypto.randomUUID(), lar.bankItemId, iniciadaEm, iniciadaEm)
    .run();
}

describe("fotografia do ciclo", () => {
  it("cenário 1 (protótipo): renda 16.568,70, contas 5.240,00, 31 dias: limite 10.769,66 e meta 178,38, com os seis percentuais", async () => {
    const lar = await prepararLar(1656870);
    await criarConta(lar, "[TEST] Aluguel", 524000, "fixos");
    const { snapshot, provisional, cycle } = await ensureCycleSnapshot(comMedidor(), lar.householdId, DIA_2);
    expect(provisional).toBe(false);
    expect(cycle.key).toBe("2026-10");
    expect(snapshot).toMatchObject({
      prevIncomeCents: 1656870,
      spendLimitCents: 1076966,
      recurringCents: 524000,
      dailyTargetCents: 17838,
      targetComputedOn: "2026-10-12",
    });
    expect(await lerCiclo(lar)).toMatchObject({
      prev_income_cents: 1656870,
      spend_limit_cents: 1076966,
      recurring_cents: 524000,
      daily_target_cents: 17838,
      target_computed_on: "2026-10-12",
      pct_fixed: 35,
      pct_comfort: 10,
      pct_education: 5,
      pct_extras: 5,
      pct_goals: 10,
      pct_pleasures: 10,
    });
  });

  it("cenário 3: sem renda anterior, sem limite e sem meta, e as contas ficam gravadas", async () => {
    const lar = await prepararLar(null);
    await criarConta(lar, "[TEST] Aluguel", 524000, "fixos");
    await ensureCycleSnapshot(comMedidor(), lar.householdId, DIA_2);
    expect(await lerCiclo(lar)).toMatchObject({
      prev_income_cents: 0,
      spend_limit_cents: null,
      recurring_cents: 524000,
      daily_target_cents: null,
    });
  });

  it("cenário 4: conta de Metas (ou Investimentos) fica fora das contas que se repetem; sem tipo conta como Prazeres", async () => {
    const lar = await prepararLar(1000000);
    await criarConta(lar, "[TEST] Parcela do apartamento", 300000, "metas");
    await criarConta(lar, "[TEST] Aporte", 50000, "investimentos");
    await criarConta(lar, "[TEST] Sem tipo", 10000, null);
    await criarConta(lar, "[TEST] Academia", 20000, "conforto", "cartao");
    const { snapshot } = await ensureCycleSnapshot(comMedidor(), lar.householdId, DIA_2);
    expect(snapshot.recurringCents).toBe(30000);
  });

  it("cenário 12: a previsão é o que foi pago no ciclo anterior, inclusive no cartão", async () => {
    const lar = await prepararLar(1656870);
    const conta = await criarConta(lar, "[TEST] Contas", 1, "fixos");
    const pagamentos: [string, number, "conta" | "cartao"][] = [
      ["boleto", -300000, "conta"],
      ["debito", -124000, "conta"],
      ["compra", -100000, "cartao"],
    ];
    for (const [movement, valor, na] of pagamentos) {
      const id = await inserirTransacao(lar, {
        movement,
        amountCents: valor,
        descricao: `[TEST] ${movement}`,
        localDate: "2026-09-25",
        na,
      });
      await env.DB.prepare("UPDATE transactions SET cycle_key = '2026-09', fixed_bill_id = ? WHERE id = ?")
        .bind(conta, id)
        .run();
    }
    const { snapshot } = await ensureCycleSnapshot(comMedidor(), lar.householdId, DIA_2);
    expect(snapshot.recurringCents).toBe(524000);
    expect(snapshot.dailyTargetCents).toBe(17838);
  });

  it("cenário 5: às 03:00 do dia 1, com a diária ainda não rodada, é provisório e nada é gravado; depois da diária, grava", async () => {
    const lar = await prepararLar(1000000);
    const antes = await ensureCycleSnapshot(comMedidor(), lar.householdId, DIA_1_MADRUGADA);
    expect(antes.provisional).toBe(true);
    expect(antes.snapshot.spendLimitCents).toBe(650000);
    expect((await lerCiclo(lar))?.target_computed_on).toBeNull();

    await execucaoTerminada(lar, "2026-10-11T06:30:00.000Z");
    const depois = await ensureCycleSnapshot(
      comMedidor(),
      lar.householdId,
      new Date("2026-10-11T07:00:00.000Z"),
    );
    expect(depois.provisional).toBe(false);
    expect((await lerCiclo(lar))?.target_computed_on).toBe("2026-10-11");
  });

  it("cenário 6: sem execução nenhuma, ao meio-dia do dia 1 grava assim mesmo", async () => {
    const lar = await prepararLar(1000000);
    expect((await ensureCycleSnapshot(comMedidor(), lar.householdId, DIA_1_MADRUGADA)).provisional).toBe(
      true,
    );
    expect((await ensureCycleSnapshot(comMedidor(), lar.householdId, DIA_1_MEIO_DIA)).provisional).toBe(
      false,
    );
    expect((await lerCiclo(lar))?.target_computed_on).toBe("2026-10-11");
  });

  it("execução que começou antes do início do ciclo, ou não terminou, não conta para (a)", async () => {
    const lar = await prepararLar(1000000);
    await execucaoTerminada(lar, "2026-10-11T02:00:00.000Z");
    await env.DB.prepare(
      "INSERT INTO sync_runs (id, bank_item_id, kind, started_at) VALUES (?, ?, 'diaria', '2026-10-11T05:00:00.000Z')",
    )
      .bind(crypto.randomUUID(), lar.bankItemId)
      .run();
    expect((await ensureCycleSnapshot(comMedidor(), lar.householdId, DIA_1_MADRUGADA)).provisional).toBe(
      true,
    );
  });

  it("cenário 7: o cron e o resumo chamando juntos gravam uma fotografia só (uma linha alterada)", async () => {
    const lar = await prepararLar(1000000);
    await Promise.all([
      ensureCycleSnapshot(comMedidor(), lar.householdId, DIA_2),
      ensureCycleSnapshot(comMedidor(), lar.householdId, DIA_2),
    ]);
    const linhas = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM cycles WHERE household_id = ? AND target_computed_on = '2026-10-12'",
    )
      .bind(lar.householdId)
      .first<{ n: number }>();
    expect(linhas?.n).toBe(1);
    // A guarda: uma segunda gravação direta não altera a linha.
    const alterou = await env.DB.prepare(
      "UPDATE cycles SET target_computed_on = '2099-01-01' WHERE household_id = ? AND key = '2026-10' AND target_computed_on IS NULL",
    )
      .bind(lar.householdId)
      .run();
    expect(alterou.meta.changes).toBe(0);
  });

  it("cenário 8: percentuais do lar mudados depois da fotografia não mudam o limite do ciclo", async () => {
    const lar = await prepararLar(1000000);
    await ensureCycleSnapshot(comMedidor(), lar.householdId, DIA_2);
    await env.DB.prepare("UPDATE households SET pct_fixed = 40, pct_goals = 5 WHERE id = ?")
      .bind(lar.householdId)
      .run();
    const { snapshot } = await ensureCycleSnapshot(comMedidor(), lar.householdId, DIA_13);
    expect(snapshot.spendLimitCents).toBe(650000);
    expect(await lerCiclo(lar)).toMatchObject({ pct_fixed: 35, pct_goals: 10, spend_limit_cents: 650000 });
  });

  it("cenário 9: salário tardio do ciclo anterior refaz limite e meta e a data do cálculo", async () => {
    const lar = await prepararLar(1000000);
    await ensureCycleSnapshot(comMedidor(), lar.householdId, DIA_2);
    await receberSalario(lar, 150000);
    await ensureCycleSnapshot(comMedidor(), lar.householdId, DIA_13);
    expect(await lerCiclo(lar)).toMatchObject({
      prev_income_cents: 1150000,
      spend_limit_cents: 747500,
      target_computed_on: "2026-10-24",
    });
  });

  it("cenário 13: marcar um pagamento do ciclo anterior como conta fixa refaz a previsão e a meta", async () => {
    const lar = await prepararLar(1656870);
    await ensureCycleSnapshot(comMedidor(), lar.householdId, DIA_2);
    expect((await lerCiclo(lar))?.recurring_cents).toBe(0);
    const conta = await criarConta(lar, "[TEST] Marcada", 1, "fixos");
    const id = await inserirTransacao(lar, {
      movement: "boleto",
      amountCents: -20000,
      descricao: "[TEST] Boleto",
      localDate: "2026-09-25",
    });
    await env.DB.prepare("UPDATE transactions SET cycle_key = '2026-09', fixed_bill_id = ? WHERE id = ?")
      .bind(conta, id)
      .run();
    await ensureCycleSnapshot(comMedidor(), lar.householdId, DIA_13);
    expect(await lerCiclo(lar)).toMatchObject({
      recurring_cents: 20000,
      daily_target_cents: Math.round((1076966 - 20000) / 31),
      target_computed_on: "2026-10-24",
    });
  });

  it("cenário 10: ciclo de transição de 24 dias divide por 24", async () => {
    const lar = await prepararLar(1000000);
    await env.DB.prepare(
      "UPDATE cycles SET ends_on = '2026-11-03' WHERE household_id = ? AND key = '2026-10'",
    )
      .bind(lar.householdId)
      .run();
    const { snapshot } = await ensureCycleSnapshot(comMedidor(), lar.householdId, DIA_2);
    expect(snapshot.dailyTargetCents).toBe(Math.round(650000 / 24));
  });

  it("até 5 idas ao D1, e a segunda chamada (nada mudou) não escreve nem altera a fotografia", async () => {
    const lar = await prepararLar(1656870);
    await criarConta(lar, "[TEST] Aluguel", 524000, "fixos");
    const primeira = newMeter();
    await ensureCycleSnapshot(comMedidor(primeira), lar.householdId, DIA_2);
    expect(primeira.calls).toBeLessThanOrEqual(5);
    const antes = await lerCiclo(lar);
    const segunda = newMeter();
    await ensureCycleSnapshot(comMedidor(segunda), lar.householdId, DIA_13);
    expect(segunda.calls).toBeLessThanOrEqual(5);
    expect(await lerCiclo(lar)).toEqual(antes);
  });

  it("um lar não enxerga a renda nem as contas de outro lar", async () => {
    const lar = await prepararLar(1000000);
    const outro = await criarOutroLar();
    await ensureCalendar(comMedidor(), outro.householdId, "2026-09-15", "2026-10-31");
    await criarConta({ ...lar, householdId: outro.householdId }, "[TEST] Do outro", 999900, "fixos");
    await ensureCycleSnapshot(comMedidor(), outro.householdId, DIA_2);
    const { snapshot } = await ensureCycleSnapshot(comMedidor(), lar.householdId, DIA_2);
    expect(snapshot).toMatchObject({ prevIncomeCents: 1000000, recurringCents: 0 });
  });
});

describe("renda do ciclo anterior congelada na fotografia (avaliação da TASK-0902)", () => {
  it("editar o salário depois da fotografia não muda o previsto nem o ficou; um recebimento novo muda o ficou e o limite", async () => {
    const lar = await prepararLar(null);
    const renda = crypto.randomUUID();
    await env.DB.prepare(
      `INSERT INTO fixed_incomes (id, household_id, name, currency, amount_cents, usual_day, arrival, statement_text,
         kept_usd_is_investment, archived_at) VALUES (?, ?, '[TEST] Salário em dólar', 'USD', 200000, 5, 'partes', NULL, 1, NULL)`,
    )
      .bind(renda, lar.householdId)
      .run();
    const receber = (valor: number) =>
      env.DB.prepare(
        `INSERT INTO fixed_income_receipts (id, fixed_income_id, cycle_key, transaction_id, amount_cents, received_on,
           fx_rate, fx_date, confirmed_by) VALUES (?, ?, '2026-09', NULL, ?, '2026-09-20', 55000, '2026-09-20', 'pessoa')`,
      )
        .bind(crypto.randomUUID(), renda, valor)
        .run();
    await receber(400000);

    const db = comMedidor();
    const antes = await computeCycleIncome(db, lar.householdId, "2026-09");
    expect(antes?.fixedIncomes[0]).toMatchObject({ expectedBrlCents: 1100000, keptCents: 700000 });

    await ensureCycleSnapshot(db, lar.householdId, DIA_2);
    expect((await lerCiclo(lar, "2026-09"))?.income_snapshot_json).toBe(JSON.stringify({ [renda]: 1100000 }));
    expect((await lerCiclo(lar))?.prev_income_cents).toBe(1100000);

    // Editar o salário (US$ 2.000 → US$ 3.000): o ciclo anterior continua com o previsto de antes.
    await env.DB.prepare("UPDATE fixed_incomes SET amount_cents = 300000 WHERE id = ?").bind(renda).run();
    const editado = await computeCycleIncome(db, lar.householdId, "2026-09");
    expect(editado?.fixedIncomes[0]).toMatchObject({ expectedBrlCents: 1100000, keptCents: 700000 });
    await ensureCycleSnapshot(db, lar.householdId, DIA_13);
    expect(await lerCiclo(lar, "2026-09")).toMatchObject({
      income_snapshot_json: JSON.stringify({ [renda]: 1100000 }),
    });
    expect((await lerCiclo(lar))?.target_computed_on).toBe("2026-10-12");

    // Um recebimento novo ainda muda o "ficou" (mas não o total, enquanto o trazido não passa do previsto).
    await receber(100000);
    const maisUm = await computeCycleIncome(db, lar.householdId, "2026-09");
    expect(maisUm?.fixedIncomes[0]).toMatchObject({ expectedBrlCents: 1100000, keptCents: 600000 });
    // E quando o trazido passa do previsto, o total e o limite do ciclo são refeitos.
    await receber(800000);
    await ensureCycleSnapshot(db, lar.householdId, DIA_13);
    expect(await lerCiclo(lar)).toMatchObject({
      prev_income_cents: 1300000,
      spend_limit_cents: 845000,
      target_computed_on: "2026-10-24",
    });
    expect((await lerCiclo(lar, "2026-09"))?.income_snapshot_json).toBe(JSON.stringify({ [renda]: 1100000 }));
  });

  it("renda que não está no JSON segue o cálculo de hoje", async () => {
    const lar = await prepararLar(null);
    const renda = crypto.randomUUID();
    await env.DB.prepare(
      `INSERT INTO fixed_incomes (id, household_id, name, currency, amount_cents, usual_day, arrival, statement_text,
         kept_usd_is_investment, archived_at) VALUES (?, ?, '[TEST] Salário', 'BRL', 500000, 5, 'manual', NULL, 1, NULL)`,
    )
      .bind(renda, lar.householdId)
      .run();
    await env.DB.prepare(
      "UPDATE cycles SET income_snapshot_json = '{}' WHERE household_id = ? AND key = '2026-09'",
    )
      .bind(lar.householdId)
      .run();
    const ciclo = await computeCycleIncome(comMedidor(), lar.householdId, "2026-09");
    expect(ciclo?.fixedIncomes[0]?.expectedBrlCents).toBe(500000);
  });
});

// Sondas da avaliação da Fable (TASK-0803, rodada 2): as guardas, o lar nas escritas e o "banco ativo".
describe("as guardas IS NULL, com a outra chamada gravando entre a leitura e a escrita", () => {
  it("quem chega depois não regrava a fotografia nem o previsto congelado", async () => {
    const lar = await prepararLar(null);
    const renda = crypto.randomUUID();
    await env.DB.prepare(
      `INSERT INTO fixed_incomes (id, household_id, name, currency, amount_cents, usual_day, arrival, statement_text,
         kept_usd_is_investment, archived_at) VALUES (?, ?, '[TEST] Salário em dólar', 'USD', 200000, 5, 'partes', NULL, 1, NULL)`,
    )
      .bind(renda, lar.householdId)
      .run();
    await env.DB.prepare(
      `INSERT INTO fixed_income_receipts (id, fixed_income_id, cycle_key, transaction_id, amount_cents, received_on,
         fx_rate, fx_date, confirmed_by) VALUES (?, ?, '2026-09', NULL, 400000, '2026-09-20', 55000, '2026-09-20', 'pessoa')`,
    )
      .bind(crypto.randomUUID(), renda)
      .run();

    // A chamada A lê e calcula; antes da escrita dela (3º batch: leitura, renda, escrita), a chamada B grava tudo.
    const real = comMedidor();
    let lotes = 0;
    const cliente = new Proxy(real.$client, {
      get(alvo, prop) {
        if (prop === "batch") {
          return async (comandos: D1PreparedStatement[]) => {
            lotes += 1;
            if (lotes === 3) {
              await env.DB.prepare("UPDATE households SET pct_fixed = 40, pct_goals = 5 WHERE id = ?")
                .bind(lar.householdId)
                .run();
              await env.DB.prepare("UPDATE fixed_incomes SET amount_cents = 300000 WHERE id = ?")
                .bind(renda)
                .run();
              await ensureCycleSnapshot(comMedidor(), lar.householdId, DIA_3);
            }
            return alvo.batch(comandos);
          };
        }
        const valor = Reflect.get(alvo, prop);
        return typeof valor === "function" ? valor.bind(alvo) : valor;
      },
    });
    const dbA = new Proxy(real, {
      get: (alvo, prop) => (prop === "$client" ? cliente : Reflect.get(alvo, prop)),
    }) as Db;
    await ensureCycleSnapshot(dbA, lar.householdId, DIA_2);
    expect(lotes).toBe(3);

    expect(await lerCiclo(lar)).toMatchObject({
      target_computed_on: "2026-10-13",
      pct_fixed: 40,
      pct_goals: 5,
      prev_income_cents: 1650000,
    });
    expect((await lerCiclo(lar, "2026-09"))?.income_snapshot_json).toBe(JSON.stringify({ [renda]: 1650000 }));
  });
});

describe("as escritas ficam no lar", () => {
  it("a primeira gravação e o recálculo de um lar não tocam os ciclos de outro lar", async () => {
    const x = await prepararLar(1000000);
    const y = await criarOutroLar();
    await ensureCalendar(comMedidor(), y.householdId, "2026-09-15", "2026-10-31");

    await ensureCycleSnapshot(comMedidor(), x.householdId, DIA_2);
    expect((await lerCiclo(y))?.target_computed_on).toBeNull();
    expect((await lerCiclo(y, "2026-09"))?.income_snapshot_json).toBeNull();

    await ensureCycleSnapshot(comMedidor(), y.householdId, DIA_2);
    const antes = await lerCiclo(y);
    await receberSalario(x, 150000);
    await ensureCycleSnapshot(comMedidor(), x.householdId, DIA_13);
    expect((await lerCiclo(x))?.prev_income_cents).toBe(1150000);
    expect(await lerCiclo(y)).toEqual(antes);
  });
});

describe("banco desconectado não segura a fotografia", () => {
  it("no 1º dia de madrugada, com o único banco desconectado, grava", async () => {
    const lar = await prepararLar(null);
    await env.DB.prepare("UPDATE bank_items SET disconnected_at = '2026-10-01T00:00:00.000Z' WHERE id = ?")
      .bind(lar.bankItemId)
      .run();
    const r = await ensureCycleSnapshot(comMedidor(), lar.householdId, DIA_1_MADRUGADA);
    expect(r.provisional).toBe(false);
  });
});

describe("base do limite: só os salários, pela conta que cada um escolheu (TASK-0219)", () => {
  const baseDe = async (lar: Lar) =>
    (await ensureCycleSnapshot(comMedidor(), lar.householdId, DIA_2)).snapshot.prevIncomeCents;

  // Três ciclos anteriores: 3.000,00, 6.000,00 e 6.600,00.
  async function tresMeses(base: string): Promise<Lar> {
    const lar = await criarLar();
    await ensureCalendar(comMedidor(), lar.householdId, "2026-07-15", "2026-10-31");
    const rendaId = await receberSalario(lar, 300000, { ciclo: "2026-07", base });
    await receberSalario(lar, 600000, { ciclo: "2026-08", rendaId });
    await receberSalario(lar, 660000, { ciclo: "2026-09", rendaId });
    return lar;
  }

  it("último mês vale só o ciclo anterior", async () => {
    expect(await baseDe(await tresMeses("ultimo"))).toBe(660000);
  });

  it("média de 3 meses soma os três e divide por três", async () => {
    expect(await baseDe(await tresMeses("media3"))).toBe(520000);
  });

  it("média de 12 meses começa no primeiro recebimento: quatro ciclos, e não doze", async () => {
    const lar = await criarLar();
    await ensureCalendar(comMedidor(), lar.householdId, "2025-12-15", "2026-10-31");
    const rendaId = await receberSalario(lar, 100000, { ciclo: "2026-06", base: "media12" });
    await receberSalario(lar, 300000, { ciclo: "2026-07", rendaId });
    await receberSalario(lar, 600000, { ciclo: "2026-08", rendaId });
    await receberSalario(lar, 660000, { ciclo: "2026-09", rendaId });
    expect(await baseDe(lar)).toBe(415000);
  });

  it("o extra do salário e a renda variável ficam fora do limite e dentro da renda do ciclo", async () => {
    const lar = await prepararLar(null);
    await receberSalario(lar, 600000, { extra: 150000 });
    const venda = await inserirTransacao(lar, {
      movement: "pix_recebido",
      amountCents: 90000,
      descricao: "[TEST] Venda",
      localDate: "2026-09-20",
      incomeKind: "variavel",
    });
    await env.DB.prepare("UPDATE transactions SET cycle_key = '2026-09' WHERE id = ?").bind(venda).run();
    expect(await baseDe(lar)).toBe(450000);
    expect(await computeCycleIncome(comMedidor(), lar.householdId, "2026-09")).toMatchObject({
      brazilSalariesCents: 450000,
      variableCents: 240000,
      totalCents: 690000,
    });
  });

  it("salário excluído não segue na média: vale só o que caiu no ciclo anterior", async () => {
    const lar = await tresMeses("media3");
    await env.DB.prepare("UPDATE fixed_incomes SET archived_at = '2026-10-11T12:00:00.000Z'").run();
    expect(await baseDe(lar)).toBe(660000);
  });
});
