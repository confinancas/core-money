import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { ensureCalendar } from "../../../src/worker/cycle/calendar";
import { ensureCycleSnapshot } from "../../../src/worker/cycle/snapshot";
import { getCycleSummary } from "../../../src/worker/cycle/summary";
import { createDb, type Db } from "../../../src/worker/db/client";
import { type Meter, newMeter } from "../../../src/worker/db/metered-d1";
import { archiveFixedBill } from "../../../src/worker/fixed-bills/service";
import {
  pendingPayablesListSql,
  pendingPayablesParams,
  pendingPayablesTotalSql,
} from "../../../src/worker/payables/pending";
import { semearPronto } from "../helpers/app";
import { criarLar, inserirTransacao, type Lar, type TransacaoSemente } from "../helpers/regras";

// Provas da rodada 2 da TASK-0804 (sondas da avaliação de 2026-12-01). Tudo [TEST], D1 local, relógio injetado. Ciclo de hoje 2026-10 (11/10 a 10/11), anterior
// 2026-09 (11/09 a 10/10). Cada sonda diz a mutação que ela mata.

const DIA_1 = new Date("2026-10-11T15:00:00.000Z"); // meio-dia em São Paulo
const DIA_1_MADRUGADA = new Date("2026-10-11T06:00:00.000Z");
const DIA_2 = new Date("2026-10-12T15:00:00.000Z");
const NOVEMBRO_MADRUGADA = new Date("2026-11-11T06:00:00.000Z"); // 1º dia do 2026-11, 03:00 em São Paulo

const comMedidor = (medidor: Meter = newMeter()): Db => createDb(env.DB, medidor);

beforeEach(async () => {
  await semearPronto(env.DB);
});

async function gastar(lar: Lar, t: TransacaoSemente & { ciclo?: string }): Promise<string> {
  const id = await inserirTransacao(lar, t);
  await env.DB.prepare("UPDATE transactions SET cycle_key = ? WHERE id = ?")
    .bind(t.ciclo ?? "2026-10", id)
    .run();
  return id;
}

async function prepararLar(rendaAnteriorCents: number | null, ate = "2026-10-31"): Promise<Lar> {
  const lar = await criarLar();
  await ensureCalendar(comMedidor(), lar.householdId, "2026-09-15", ate);
  if (rendaAnteriorCents !== null) {
    await gastar(lar, {
      movement: "pix_recebido",
      amountCents: rendaAnteriorCents,
      descricao: "[TEST] Venda",
      localDate: "2026-09-20",
      incomeKind: "variavel",
      ciclo: "2026-09",
    });
  }
  return lar;
}

async function criarConta(
  householdId: string,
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
    .bind(id, householdId, nome, valor, forma, tipo)
    .run();
  return id;
}

async function criarOcorrencia(
  contaId: string,
  ciclo: string,
  valor: number,
  status = "pendente",
): Promise<string> {
  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO fixed_bill_occurrences (id, fixed_bill_id, cycle_key, due_on, expected_cents, paid_transaction_id, paid_on, status)
     VALUES (?, ?, ?, NULL, ?, NULL, NULL, ?)`,
  )
    .bind(id, contaId, ciclo, valor, status)
    .run();
  return id;
}

async function criarFatura(
  cardId: string,
  ciclo: string | null,
  valor: number,
  status = "fechada",
): Promise<string> {
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO bills (id, card_id, closes_on, due_on, amount_cents, status, cycle_key) VALUES (?, ?, '2026-10-03', '2026-10-03', ?, ?, ?)",
  )
    .bind(id, cardId, valor, status, ciclo)
    .run();
  return id;
}

const resumo = (lar: Pick<Lar, "householdId">, now: Date = DIA_1, cycleKey?: string) =>
  getCycleSummary(comMedidor(), lar.householdId, { now, cycleKey });

const pendentes = async (householdId: string, ciclo = "2026-10") => {
  const params = pendingPayablesParams(householdId, ciclo);
  const lista = await env.DB.prepare(pendingPayablesListSql)
    .bind(...params)
    .all<{ id: string; kind: string; cycle_key: string; amount_cents: number }>();
  const total = await env.DB.prepare(pendingPayablesTotalSql)
    .bind(...params)
    .first<{ total: number }>();
  return { lista: lista.results, total: total?.total ?? null };
};

// Um outro lar com TUDO o que o resumo lê: calendário com a mesma chave e outras datas, fotografia gravada, balanço
// concluído, transações nos dois ciclos, banco com conta e cartão, fatura fechada, contas fixas (boleto e cartão) com
// ocorrências pendentes nos dois ciclos. O id é escolhido para vir antes (0000...) ou depois (ffff...) do lar do teste.
async function outroLarCompleto(householdId: string): Promise<void> {
  const conexao = crypto.randomUUID();
  const banco = crypto.randomUUID();
  const conta = crypto.randomUUID();
  const cartao = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO households (id, brand, created_at) VALUES (?, 'matrimoney', '2026-01-01T00:00:00.000Z')",
    ).bind(householdId),
    env.DB.prepare(
      "INSERT INTO cycles (household_id, key, starts_on, ends_on) VALUES (?, '2026-09', '2026-09-13', '2026-10-10')",
    ).bind(householdId),
    env.DB.prepare(
      `INSERT INTO cycles (household_id, key, starts_on, ends_on, prev_income_cents, spend_limit_cents, recurring_cents,
         daily_target_cents, target_computed_on, balance_closed_at, pct_fixed, pct_comfort, pct_education, pct_extras,
         pct_goals, pct_pleasures)
       VALUES (?, '2026-10', '2026-10-11', '2026-11-12', 999, 888, 777, 66, '2026-10-11', '2026-10-11T01:00:00.000Z',
         1, 2, 3, 4, 5, 6)`,
    ).bind(householdId),
    env.DB.prepare(
      "INSERT INTO pluggy_connections (id, household_id, label, created_at) VALUES (?, ?, '[TEST] Outra', '2026-01-01T00:00:00.000Z')",
    ).bind(conexao, householdId),
    env.DB.prepare(
      "INSERT INTO bank_items (id, connection_id, institution_name, created_at) VALUES (?, ?, '[TEST] Banco do outro lar', '2026-01-01T00:00:00.000Z')",
    ).bind(banco, conexao),
    env.DB.prepare(
      "INSERT INTO accounts (id, bank_item_id, kind, name, balance_cents, overdraft_used_cents, balance_at) VALUES (?, ?, 'corrente', '[TEST] Conta do outro', 77777, 5000, '2099-01-01T00:00:00.000Z')",
    ).bind(conta, banco),
    env.DB.prepare(
      "INSERT INTO cards (id, bank_item_id, last4, name) VALUES (?, ?, '4321', '[TEST] Cartão do outro')",
    ).bind(cartao, banco),
  ]);
  await criarFatura(cartao, "2026-09", 88888);
  for (const [ciclo, data, valor] of [
    ["2026-10", "2026-10-11", -99999],
    ["2026-09", "2026-09-11", -55555],
  ] as const) {
    await env.DB.prepare(
      `INSERT INTO transactions (id, household_id, external_id, bank_item_id, account_id, card_id, movement, occurred_at, local_date,
         amount_cents, original_description, establishment_key, cycle_key, last_seen_at)
       VALUES (?, ?, ?, ?, ?, NULL, 'compra', ?, ?, ?, '[TEST] Do outro lar', 'x', ?, '2026-10-12T12:00:00.000Z')`,
    )
      .bind(
        crypto.randomUUID(),
        householdId,
        `[TEST] ${crypto.randomUUID()}`,
        banco,
        conta,
        `${data}T12:00:00.000Z`,
        data,
        valor,
        ciclo,
      )
      .run();
  }
  const boleto = await criarConta(householdId, "[TEST] Boleto do outro", 4444, "fixos");
  await criarOcorrencia(boleto, "2026-09", 4444);
  await criarOcorrencia(boleto, "2026-10", 3333);
  const noCartao = await criarConta(householdId, "[TEST] Cartão do outro", 2222, "conforto", "cartao");
  await criarOcorrencia(noCartao, "2026-10", 2222);
}

describe("S1 — a fotografia vem da linha de cycles, não do retorno de ensureCycleSnapshot", () => {
  // Mata M1 (com a fotografia gravada, usar garantida.snapshot nos números).
  it("S1a: a linha gravada com limite e meta diferentes do que o ensure calcularia é a que aparece", async () => {
    const lar = await prepararLar(1000000);
    await ensureCycleSnapshot(comMedidor(), lar.householdId, DIA_1); // grava 650000
    // Renda e previsão iguais: o ensure não recalcula, e devolve o próprio cálculo (650000).
    await env.DB.prepare(
      "UPDATE cycles SET spend_limit_cents = 123456, daily_target_cents = 777 WHERE household_id = ? AND key = '2026-10'",
    )
      .bind(lar.householdId)
      .run();
    const devolvido = await ensureCycleSnapshot(comMedidor(), lar.householdId, DIA_2);
    expect(devolvido.snapshot.spendLimitCents).toBe(650000); // o retorno difere da linha
    const r = await resumo(lar, DIA_2);
    expect(r).toMatchObject({ provisional: false, spendLimitCents: 123456, dailyTargetCents: 777 });
    expect(r.remainingCents).toBe(123456);
  });

  it("S1b: quem perde a corrida da primeira gravação mostra o que ficou gravado (o da outra chamada)", async () => {
    const lar = await prepararLar(1000000);
    const real = comMedidor();
    let lotes = 0;
    // A chamada A (o resumo) lê e calcula com 65%; antes da escrita dela (3º batch: leitura, renda, escrita), os
    // percentuais do lar mudam e a chamada B (o cron) grava com 70%. A escrita de A altera 0 linhas.
    const cliente = new Proxy(real.$client, {
      get(alvo, prop) {
        if (prop === "batch") {
          return async (comandos: D1PreparedStatement[]) => {
            lotes += 1;
            if (lotes === 3) {
              await env.DB.prepare("UPDATE households SET pct_fixed = 40, pct_goals = 5 WHERE id = ?")
                .bind(lar.householdId)
                .run();
              await ensureCycleSnapshot(comMedidor(), lar.householdId, DIA_1);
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
    const r = await getCycleSummary(dbA, lar.householdId, { now: DIA_1 });
    expect(lotes).toBe(4); // leitura, renda, escrita (0 linhas) e o batch do resumo
    const linha = await env.DB.prepare(
      "SELECT spend_limit_cents AS l, pct_fixed AS f FROM cycles WHERE household_id = ? AND key = '2026-10'",
    )
      .bind(lar.householdId)
      .first<{ l: number; f: number }>();
    expect(linha).toEqual({ l: 700000, f: 40 });
    expect(r).toMatchObject({ provisional: false, limitPct: 70, spendLimitCents: 700000 });
    expect(r.dailyTargetCents).toBe(Math.round(700000 / 31));
  });
});

describe("S2 — o lar em toda consulta, inclusive contas fixas, ocorrências, ciclo e ciclo anterior", () => {
  // Mata M3, M4 e M4b (linha do ciclo e do anterior sem o lar), M7 e M7b (gasto do anterior sem o lar), M9 (contas a
  // vencer sem o lar) e P5 (ocorrências pendentes sem o lar). O cenário 18 do executor só cobre transações do ciclo,
  // saldo e fatura. Dois lares nascem ANTES do lar do teste (rowid menor e id menor: numa consulta sem o lar, as
  // linhas deles vêm primeiro) e um depois.
  it("o resumo e a lista de pendentes do lar não mudam com outros lares que têm dados de todo tipo", async () => {
    const lar = await criarLar(); // o repositório só cria o primeiro lar; o calendário dele vem depois dos outros
    // Um lar só com um ciclo de outra chave que termina no mesmo dia do ciclo anterior do lar do teste.
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO households (id, brand, created_at) VALUES ('00000000-0000-4000-8000-000000000000', 'matrimoney', '2026-01-01T00:00:00.000Z')",
      ),
      env.DB.prepare(
        "INSERT INTO cycles (household_id, key, starts_on, ends_on) VALUES ('00000000-0000-4000-8000-000000000000', '2026-08', '2026-08-13', '2026-10-10')",
      ),
    ]);
    await outroLarCompleto("00000000-0000-4000-8000-000000000001");

    await ensureCalendar(comMedidor(), lar.householdId, "2026-09-15", "2026-10-31");
    await gastar(lar, {
      movement: "pix_recebido",
      amountCents: 1000000,
      descricao: "[TEST] Venda",
      localDate: "2026-09-20",
      incomeKind: "variavel",
      ciclo: "2026-09",
    });
    const luz = await criarConta(lar.householdId, "[TEST] Luz", 40980, "fixos");
    await criarOcorrencia(luz, "2026-09", 30000); // atrasada do ciclo anterior
    await criarConta(lar.householdId, "[TEST] Academia", 15000, "conforto", "cartao");
    await criarFatura(lar.cardId, "2026-09", 198000);
    await gastar(lar, {
      movement: "compra",
      amountCents: -64100,
      descricao: "[TEST] Compra",
      localDate: "2026-10-11",
    });
    await gastar(lar, {
      movement: "compra",
      amountCents: -50000,
      descricao: "[TEST] Antes",
      localDate: "2026-09-11",
      ciclo: "2026-09",
    });
    await env.DB.prepare(
      "UPDATE accounts SET balance_cents = 112000, overdraft_used_cents = 57000, balance_at = '2026-10-11T09:12:00.000Z' WHERE id = ?",
    )
      .bind(lar.accountId)
      .run();

    const antes = await resumo(lar, DIA_2);
    expect(antes).toEqual({
      today: "2026-10-12",
      cycle: {
        key: "2026-10",
        label: "Outubro",
        startsOn: "2026-10-11",
        endsOn: "2026-11-10",
        dayIndex: 2,
        totalDays: 31,
        daysLeft: 30,
        isCurrent: true,
      },
      provisional: false,
      prevCycleKey: "2026-09",
      prevIncomeCents: 1000000,
      limitPct: 65,
      spendLimitCents: 650000,
      spentCents: 64100,
      spentPct: 10,
      remainingCents: 585900,
      pace: {
        prevCycleKey: "2026-09",
        prevSameDayDate: "2026-09-12",
        spentToDateCents: 64100,
        prevSameDaySpentCents: 50000,
        deltaPct: 28,
      },
      dailyTargetCents: 19162, // (650000 − 55980) ÷ 31
      targetComputedOn: "2026-10-12",
      canSpendTodayCents: 17664, // (650000 − 64100 − 55980) ÷ 30
      canSpendDiffCents: -1498,
      shortfallCents: 0,
      recurring: { totalCents: 55980, pendingCents: 55980 },
      deposit: {
        pendingCents: 198000 + 30000 + 40980,
        balanceCents: 112000,
        overdraftCents: 57000,
        neededCents: 268980 - 112000 + 57000,
        balancesAt: "2026-10-11T09:12:00.000Z",
        balanceBanks: ["[TEST] Banco"],
        balanceClosedAt: null,
      },
    });
    const listaAntes = await pendentes(lar.householdId);
    expect(listaAntes.lista.map((l) => [l.kind, l.cycle_key, l.amount_cents])).toEqual(
      expect.arrayContaining([
        ["fatura", "2026-09", 198000],
        ["conta", "2026-09", 30000],
        ["conta", "2026-10", 40980],
      ]),
    );
    expect(listaAntes.lista).toHaveLength(3);
    expect(listaAntes.total).toBe(268980);

    await outroLarCompleto("ffffffff-ffff-4fff-8fff-ffffffffffff");
    expect(await resumo(lar, DIA_2)).toEqual(antes);
    expect(await pendentes(lar.householdId)).toEqual(listaAntes);
  });
});

describe("S3 — o custo em idas ao D1, em valores absolutos", () => {
  const idas = async (fn: (db: Db) => Promise<unknown>): Promise<number> => {
    const medidor = newMeter();
    await fn(comMedidor(medidor));
    return medidor.calls;
  };
  const desgravar = (lar: Lar) =>
    env.DB.prepare(
      "UPDATE cycles SET target_computed_on = NULL, prev_income_cents = NULL, recurring_cents = NULL WHERE household_id = ? AND key = '2026-10'",
    )
      .bind(lar.householdId)
      .run();

  it("4 com a fotografia gravada, 5 na primeira gravação, 6 quando ainda nasce uma ocorrência; ciclo passado, 4", async () => {
    const lar = await prepararLar(1000000);
    await criarConta(lar.householdId, "[TEST] Aluguel", 52400, "fixos");
    await ensureCycleSnapshot(comMedidor(), lar.householdId, DIA_1); // cria a ocorrência e grava

    expect(await idas((db) => getCycleSummary(db, lar.householdId, { now: DIA_1 }))).toBe(4);
    expect(
      await idas((db) => getCycleSummary(db, lar.householdId, { now: DIA_1, cycleKey: "2026-09" })),
    ).toBe(4);

    await desgravar(lar);
    expect(await idas((db) => getCycleSummary(db, lar.householdId, { now: DIA_1 }))).toBe(5);

    // Provisória (madrugada do dia 1, sem execução do banco): não grava, 3 do ensure + 1.
    await desgravar(lar);
    expect(await idas((db) => getCycleSummary(db, lar.householdId, { now: DIA_1_MADRUGADA }))).toBe(4);

    // Primeira gravação com uma conta fixa nova (a ocorrência nasce no ensure): mais uma ida.
    await criarConta(lar.householdId, "[TEST] Internet", 9990, "fixos");
    expect(await idas((db) => getCycleSummary(db, lar.householdId, { now: DIA_1 }))).toBe(6);
  });
});

describe("S4 — conta fixa arquivada com ocorrência pendente de ciclo antigo", () => {
  // Decisão do Opus: a conta arquivada sai das Contas do mês e do depósito (TASK-0406). Mata a retirada do
  // archived_at IS NULL de pending.ts e, pela primeira asserção, P7b (o.cycle_key = ? no lugar de <=).
  it("a pendente de 2026-09 entra no depósito antes de arquivar a conta e sai dele (e da lista) depois", async () => {
    const lar = await prepararLar(1000000);
    const conta = await criarConta(lar.householdId, "[TEST] Internet", 12000, "fixos");
    const antiga = await criarOcorrencia(conta, "2026-09", 30000);
    const r1 = await resumo(lar, DIA_1); // o ensure cria a ocorrência de 2026-10 (previsão = valor da conta)
    expect(r1.deposit?.pendingCents).toBe(30000 + 12000);
    expect(r1.recurring.pendingCents).toBe(12000);
    expect((await pendentes(lar.householdId)).lista.map((l) => l.id)).toContain(antiga);

    const arquivou = await archiveFixedBill(comMedidor(), {
      householdId: lar.householdId,
      id: conta,
      ciclo: { key: "2026-10", startsOn: "2026-10-11", endsOn: "2026-11-10" },
      now: "2026-10-12T15:00:00.000Z",
    });
    expect(arquivou).toBe(true);

    const r2 = await resumo(lar, DIA_2);
    expect(r2.recurring.pendingCents).toBe(0);
    expect(r2.deposit?.pendingCents).toBe(0);
    const { lista, total } = await pendentes(lar.householdId);
    expect(lista).toEqual([]);
    expect(total).toBe(0);
  });
});

describe("TASK-0405 — conta fixa arquivada com ocorrência pendente no ciclo atual", () => {
  it("não entra no recurring.pendingCents do resumo nem no depósito", async () => {
    const lar = await prepararLar(1000000);
    const ativa = await criarConta(lar.householdId, "[TEST] Água", 8000, "fixos");
    const arquivada = await criarConta(lar.householdId, "[TEST] Gás", 5000, "fixos");
    await criarOcorrencia(ativa, "2026-10", 8000);
    await criarOcorrencia(arquivada, "2026-10", 5000);
    await env.DB.prepare("UPDATE fixed_bills SET archived_at = ? WHERE id = ?")
      .bind("2026-10-12T15:00:00.000Z", arquivada)
      .run();
    const r = await resumo(lar, DIA_2);
    expect(r.recurring.pendingCents).toBe(8000);
    expect(r.deposit?.pendingCents).toBe(8000);
  });
});

describe("S5 — gasto até hoje", () => {
  // Mata M6 (spent_to_date sem o corte por local_date).
  it("uma compra do ciclo com data depois de hoje entra em spentCents e não em pace.spentToDateCents", async () => {
    const lar = await prepararLar(1000000);
    await gastar(lar, {
      movement: "compra",
      amountCents: -1000,
      descricao: "[TEST] Hoje",
      localDate: "2026-10-11",
    });
    await gastar(lar, {
      movement: "compra",
      amountCents: -2000,
      descricao: "[TEST] Dia 20",
      localDate: "2026-10-20",
    });
    const r = await resumo(lar, DIA_1);
    expect(r.spentCents).toBe(3000);
    expect(r.pace?.spentToDateCents).toBe(1000);
  });
});

describe("S5b — o gasto do ciclo anterior usa o predicado do anel", () => {
  // Mata M18b (gasto do anterior com CYCLE_OUTFLOW_SQL, que inclui Metas e Investimentos).
  it("um Pix de Metas no mesmo dia do ciclo anterior não entra em prevSameDaySpentCents", async () => {
    const lar = await prepararLar(1000000);
    await gastar(lar, {
      movement: "compra",
      amountCents: -5000,
      descricao: "[TEST] Antes",
      localDate: "2026-09-11",
      ciclo: "2026-09",
    });
    await gastar(lar, {
      movement: "pix_enviado",
      amountCents: -40000,
      descricao: "[TEST] Meta antiga",
      localDate: "2026-09-11",
      ciclo: "2026-09",
      spendType: "metas",
    });
    await gastar(lar, {
      movement: "compra",
      amountCents: -1000,
      descricao: "[TEST] Hoje",
      localDate: "2026-10-11",
    });
    expect((await resumo(lar, DIA_1)).pace).toMatchObject({
      prevSameDaySpentCents: 5000,
      spentToDateCents: 1000,
      deltaPct: -80,
    });
  });
});

describe("S6 — provisória que é gravada por outra chamada antes do batch do resumo", () => {
  it("o resumo ainda diz provisional: true, com targetComputedOn nulo, e a linha já está gravada (nota)", async () => {
    const lar = await prepararLar(1000000);
    const real = comMedidor();
    let lotes = 0;
    const cliente = new Proxy(real.$client, {
      get(alvo, prop) {
        if (prop === "batch") {
          return async (comandos: D1PreparedStatement[]) => {
            lotes += 1;
            // 3º batch = o do resumo (leitura, renda e, sem gravar, o batch de leituras).
            if (lotes === 3) await ensureCycleSnapshot(comMedidor(), lar.householdId, DIA_1);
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
    const r = await getCycleSummary(dbA, lar.householdId, { now: DIA_1_MADRUGADA });
    expect(lotes).toBe(3);
    expect(r).toMatchObject({ provisional: true, targetComputedOn: null, spendLimitCents: 650000 });
    const gravada = await env.DB.prepare(
      "SELECT target_computed_on AS t FROM cycles WHERE household_id = ? AND key = '2026-10'",
    )
      .bind(lar.householdId)
      .first<{ t: string | null }>();
    expect(gravada?.t).toBe("2026-10-11");
  });
});

describe("S8 — ciclo passado com fotografia gravada, pedido quando o ciclo de hoje ainda é provisório", () => {
  // Mata M2 (provisoria = garantida.provisional, sem olhar se a chave pedida é a do ciclo de hoje).
  it("devolve a fotografia gravada do ciclo pedido, com provisional: false", async () => {
    const lar = await prepararLar(1000000, "2026-11-30");
    await ensureCycleSnapshot(comMedidor(), lar.householdId, DIA_2); // grava 2026-10 no dia 12
    await gastar(lar, {
      movement: "compra",
      amountCents: -4000,
      descricao: "[TEST] Outubro",
      localDate: "2026-10-20",
    });

    const hoje = await resumo(lar, NOVEMBRO_MADRUGADA);
    expect(hoje).toMatchObject({
      provisional: true,
      spendLimitCents: null,
      cycle: { key: "2026-11", isCurrent: true },
    });
    expect(await resumo(lar, NOVEMBRO_MADRUGADA, "2026-11")).toEqual(hoje);

    const passado = await resumo(lar, NOVEMBRO_MADRUGADA, "2026-10");
    expect(passado).toMatchObject({
      provisional: false,
      cycle: { key: "2026-10", isCurrent: false, dayIndex: 31, totalDays: 31, daysLeft: 0 },
      prevCycleKey: "2026-09",
      prevIncomeCents: 1000000,
      limitPct: 65,
      spendLimitCents: 650000,
      spentCents: 4000,
      spentPct: 1,
      remainingCents: 646000,
      dailyTargetCents: Math.round(650000 / 31),
      targetComputedOn: "2026-10-12",
      recurring: { totalCents: 0, pendingCents: 0 },
      pace: null,
      canSpendTodayCents: null,
      canSpendDiffCents: null,
      shortfallCents: null,
      deposit: null,
    });
  });
});

describe("S13 — saldos: só conta corrente, MAX por conta, bancos na ordem de conexão", () => {
  // Mata M14 (sem a.kind = 'corrente'), M15b (MAX sobre a soma do banco, e não por conta) e M20 (sem o ORDER BY).
  it("caixinha e poupança ficam fora; o negativo de uma conta não abate o saldo da outra; o banco mais antigo vem primeiro", async () => {
    const lar = await prepararLar(1000000);
    const conexao = await env.DB.prepare("SELECT connection_id AS c FROM bank_items WHERE id = ?")
      .bind(lar.bankItemId)
      .first<{ c: string }>();
    const antigo = crypto.randomUUID();
    const soCaixinha = crypto.randomUUID();
    const conta = (banco: string, tipo: string, saldo: number, cheque: number, em: string) =>
      env.DB.prepare(
        "INSERT INTO accounts (id, bank_item_id, kind, name, balance_cents, overdraft_used_cents, balance_at) VALUES (?, ?, ?, '[TEST] Conta', ?, ?, ?)",
      ).bind(crypto.randomUUID(), banco, tipo, saldo, cheque, em);
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO bank_items (id, connection_id, institution_name, created_at) VALUES (?, ?, '[TEST] Banco antigo', '2026-01-01T00:00:00.000Z')",
      ).bind(antigo, conexao?.c),
      env.DB.prepare(
        "INSERT INTO bank_items (id, connection_id, institution_name, created_at) VALUES (?, ?, '[TEST] Banco só caixinha', '2026-02-01T00:00:00.000Z')",
      ).bind(soCaixinha, conexao?.c),
      conta(antigo, "corrente", -10000, 10000, "2026-10-11T08:00:00.000Z"),
      conta(antigo, "corrente", 50000, 0, "2026-10-11T10:30:00.000Z"),
      conta(antigo, "caixinha", 99999, 0, "2026-10-11T11:00:00.000Z"),
      conta(antigo, "poupanca", 88888, 0, "2026-10-11T11:00:00.000Z"),
      conta(soCaixinha, "caixinha", 77777, 0, "2026-10-11T11:30:00.000Z"),
      env.DB.prepare(
        "UPDATE accounts SET balance_cents = 2000, balance_at = '2026-10-11T09:00:00.000Z' WHERE id = ?",
      ).bind(lar.accountId),
    ]);
    expect((await resumo(lar, DIA_1)).deposit).toEqual({
      pendingCents: 0,
      balanceCents: 52000,
      overdraftCents: 10000,
      neededCents: 0 - 52000 + 10000,
      balancesAt: "2026-10-11T10:30:00.000Z",
      balanceBanks: ["[TEST] Banco antigo", "[TEST] Banco"],
      balanceClosedAt: null,
    });
  });
});

describe("S16 — o que entra em recurring.pendingCents e em deposit.pendingCents", () => {
  // Mata M11 (contas a vencer sem o filtro de tipo) e P7 (ocorrências pendentes sem cycle_key <=).
  it("conta de Metas fica fora das contas a vencer e dentro do depósito; dispensada, ocorrência futura e fatura sem ciclo ficam fora", async () => {
    const lar = await prepararLar(1000000);
    await criarConta(lar.householdId, "[TEST] Parcela do apartamento", 20000, "metas");
    await criarConta(lar.householdId, "[TEST] Sem tipo", 5000, null);
    const dispensada = await criarConta(lar.householdId, "[TEST] Dispensada", 7000, "fixos");
    const futura = await criarConta(lar.householdId, "[TEST] Futura", 9000, "fixos");
    await ensureCycleSnapshot(comMedidor(), lar.householdId, DIA_1); // cria as quatro ocorrências de 2026-10
    await env.DB.batch([
      env.DB.prepare(
        "UPDATE fixed_bill_occurrences SET status = 'dispensada' WHERE fixed_bill_id = ? AND cycle_key = '2026-10'",
      ).bind(dispensada),
      env.DB.prepare(
        "UPDATE fixed_bill_occurrences SET cycle_key = '2026-11' WHERE fixed_bill_id = ? AND cycle_key = '2026-10'",
      ).bind(futura),
    ]);
    await criarFatura(lar.cardId, null, 12345); // fechada, sem ciclo atribuído

    const r = await resumo(lar, DIA_2);
    // O ensure recria a ocorrência de 2026-10 da conta "Futura" (a que existia foi levada para 2026-11).
    expect(r.recurring.pendingCents).toBe(5000 + 9000);
    expect(r.deposit?.pendingCents).toBe(20000 + 5000 + 9000);
    const { lista, total } = await pendentes(lar.householdId);
    expect(total).toBe(20000 + 5000 + 9000);
    expect(lista.every((l) => l.cycle_key <= "2026-10")).toBe(true);
  });
});
