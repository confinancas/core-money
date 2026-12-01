import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { sameDayInPrevious } from "../../../src/shared/cycle";
import { createApp } from "../../../src/worker/app";
import { ensureCalendar } from "../../../src/worker/cycle/calendar";
import { ensureCycleSnapshot } from "../../../src/worker/cycle/snapshot";
import { getCycleSummary } from "../../../src/worker/cycle/summary";
import { createDb, type Db } from "../../../src/worker/db/client";
import { type Meter, newMeter } from "../../../src/worker/db/metered-d1";
import {
  pendingPayablesListSql,
  pendingPayablesParams,
  pendingPayablesTotalSql,
} from "../../../src/worker/payables/pending";
import { aquecerOPortao, callApi, semearPronto } from "../helpers/app";
import {
  criarLar,
  criarOutroLar,
  inserirTransacao,
  type Lar,
  type TransacaoSemente,
} from "../helpers/regras";

// Cálculos do dia (TASK-0804), D1 local, tudo [TEST], relógio injetado. O ciclo de hoje é o 2026-10 (11/10 a 10/11,
// 31 dias) e o anterior é o 2026-09 (11/09 a 10/10). O lar nasce com 35/10/5/5/10/10: limite = 65% da renda anterior.

const DIA_1 = new Date("2026-10-11T15:00:00.000Z"); // meio-dia em São Paulo: a fotografia já grava
const DIA_1_MADRUGADA = new Date("2026-10-11T06:00:00.000Z");
const DIA_2 = new Date("2026-10-12T15:00:00.000Z");
const ULTIMO_DIA = new Date("2026-11-10T15:00:00.000Z");

const comMedidor = (medidor: Meter = newMeter()): Db => createDb(env.DB, medidor);

beforeEach(async () => {
  await semearPronto(env.DB);
});

async function prepararLar(rendaAnteriorCents: number | null): Promise<Lar> {
  const lar = await criarLar();
  await ensureCalendar(comMedidor(), lar.householdId, "2026-09-15", "2026-10-31");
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

// Uma transação de teste já com o ciclo atribuído (e, se pedido, oculta).
async function gastar(lar: Lar, t: TransacaoSemente & { ciclo?: string; oculta?: boolean }): Promise<string> {
  const id = await inserirTransacao(lar, t);
  await env.DB.prepare("UPDATE transactions SET cycle_key = ?, hidden = ? WHERE id = ?")
    .bind(t.ciclo ?? "2026-10", t.oculta ? 1 : 0, id)
    .run();
  return id;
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

async function marcarOcorrencia(contaId: string, ciclo: string, status: string): Promise<void> {
  await env.DB.prepare(
    "UPDATE fixed_bill_occurrences SET status = ? WHERE fixed_bill_id = ? AND cycle_key = ?",
  )
    .bind(status, contaId, ciclo)
    .run();
}

async function criarFatura(
  cardId: string,
  ciclo: string,
  valor: number | null,
  status = "fechada",
  fecha = "2026-10-03",
): Promise<string> {
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO bills (id, card_id, closes_on, due_on, amount_cents, status, cycle_key) VALUES (?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(id, cardId, fecha, fecha, valor, status, ciclo)
    .run();
  return id;
}

async function resumo(lar: Lar, now: Date = DIA_1, cycleKey?: string) {
  return getCycleSummary(comMedidor(), lar.householdId, { now, cycleKey });
}

const comoJson = <T>(valor: T): T => JSON.parse(JSON.stringify(valor)) as T;

describe("getCycleSummary", () => {
  it("cenários 1 e 2: o exemplo do protótipo, campo a campo (compra de 05/10 na fatura que fecha em 03/11 já conta)", async () => {
    const lar = await prepararLar(1656870);
    const aluguel = await criarConta(lar, "[TEST] Aluguel", 483020, "fixos");
    const luz = await criarConta(lar, "[TEST] Luz", 40980, "fixos");
    // A fotografia grava no meio-dia do dia 1, com as duas contas a vencer.
    await ensureCycleSnapshot(comMedidor(), lar.householdId, DIA_1);
    await marcarOcorrencia(aluguel, "2026-10", "paga");
    await gastar(lar, {
      movement: "compra",
      amountCents: -641000,
      descricao: "[TEST] Compra",
      na: "cartao",
      localDate: "2026-10-05",
    });
    // Ritmo: 5.000,00 no mesmo dia do ciclo anterior; o que veio depois não entra.
    await gastar(lar, {
      movement: "compra",
      amountCents: -500000,
      descricao: "[TEST] Antes",
      localDate: "2026-09-11",
      ciclo: "2026-09",
    });
    await gastar(lar, {
      movement: "compra",
      amountCents: -7777,
      descricao: "[TEST] Depois",
      localDate: "2026-09-12",
      ciclo: "2026-09",
    });
    // Depósito: 1.980,00 de fatura fechada + a luz de 409,80 (2.389,80), saldo 1.120,00 e cheque especial 570,00.
    await criarFatura(lar.cardId, "2026-09", 198000);
    await env.DB.prepare(
      "UPDATE accounts SET balance_cents = 112000, overdraft_used_cents = 57000, balance_at = '2026-10-11T09:12:00.000Z' WHERE id = ?",
    )
      .bind(lar.accountId)
      .run();
    expect(luz).toBeTruthy();

    expect(await resumo(lar)).toEqual({
      today: "2026-10-11",
      cycle: {
        key: "2026-10",
        label: "Outubro",
        startsOn: "2026-10-11",
        endsOn: "2026-11-10",
        dayIndex: 1,
        totalDays: 31,
        daysLeft: 31,
        isCurrent: true,
      },
      provisional: false,
      prevCycleKey: "2026-09",
      prevIncomeCents: 1656870,
      limitPct: 65,
      spendLimitCents: 1076966,
      spentCents: 641000,
      spentPct: 60,
      remainingCents: 435966,
      pace: {
        prevCycleKey: "2026-09",
        prevSameDayDate: "2026-09-11",
        spentToDateCents: 641000,
        prevSameDaySpentCents: 500000,
        deltaPct: 28,
      },
      dailyTargetCents: 17838,
      targetComputedOn: "2026-10-11",
      canSpendTodayCents: 12741,
      canSpendDiffCents: -5097,
      shortfallCents: 0,
      recurring: { totalCents: 524000, pendingCents: 40980 },
      deposit: {
        pendingCents: 238980,
        balanceCents: 112000,
        overdraftCents: 57000,
        neededCents: 183980,
        balancesAt: "2026-10-11T09:12:00.000Z",
        balanceBanks: ["[TEST] Banco"],
        balanceClosedAt: null,
      },
    });
  });

  it("cenário 3: pagamento de fatura, transferência interna, oculta, removida e Pix de Metas ou Investimentos não contam", async () => {
    const lar = await prepararLar(1000000);
    await gastar(lar, { movement: "compra", amountCents: -1000, descricao: "[TEST] Conta" });
    await gastar(lar, { movement: "pagamento_fatura", amountCents: -50000, descricao: "[TEST] Fatura" });
    await gastar(lar, {
      movement: "transferencia_interna",
      amountCents: -30000,
      descricao: "[TEST] Entre contas",
    });
    await gastar(lar, { movement: "compra", amountCents: -20000, descricao: "[TEST] Oculta", oculta: true });
    await gastar(lar, {
      movement: "compra",
      amountCents: -20000,
      descricao: "[TEST] Removida",
      removedAt: "2026-10-12T00:00:00.000Z",
    });
    await gastar(lar, {
      movement: "pix_enviado",
      amountCents: -40000,
      descricao: "[TEST] Meta",
      spendType: "metas",
    });
    await gastar(lar, {
      movement: "pix_enviado",
      amountCents: -60000,
      descricao: "[TEST] Invest",
      spendType: "investimentos",
    });
    expect((await resumo(lar)).spentCents).toBe(1000);
  });

  it("cenário 4: um estorno de 100,00 baixa o gasto em 100,00", async () => {
    const lar = await prepararLar(1000000);
    await gastar(lar, { movement: "compra", amountCents: -30000, descricao: "[TEST] Compra", na: "cartao" });
    const antes = (await resumo(lar)).spentCents;
    await gastar(lar, { movement: "estorno", amountCents: 10000, descricao: "[TEST] Estorno", na: "cartao" });
    expect((await resumo(lar)).spentCents).toBe(antes - 10000);
  });

  it("cenário 8: sem renda anterior, limite e derivados nulos; gasto e depósito calculados", async () => {
    const lar = await prepararLar(null);
    await gastar(lar, { movement: "compra", amountCents: -1000, descricao: "[TEST] Compra" });
    await env.DB.prepare("UPDATE accounts SET balance_cents = 5000 WHERE id = ?").bind(lar.accountId).run();
    const r = await resumo(lar);
    expect(r).toMatchObject({
      spendLimitCents: null,
      spentPct: null,
      canSpendTodayCents: null,
      canSpendDiffCents: null,
      remainingCents: null,
      shortfallCents: null,
      spentCents: 1000,
    });
    expect(r.deposit).toMatchObject({ balanceCents: 5000, neededCents: -5000 });
  });

  it("cenário 9: sem gasto no mesmo dia do ciclo anterior, deltaPct é nulo", async () => {
    const lar = await prepararLar(1000000);
    await gastar(lar, { movement: "compra", amountCents: -1000, descricao: "[TEST] Compra" });
    expect((await resumo(lar)).pace).toMatchObject({ prevSameDaySpentCents: 0, deltaPct: null });
  });

  it("cenário 10: ciclo anterior mais curto, o mesmo dia é o último dia dele (o MIN do SQL, conferido com sameDayInPrevious)", async () => {
    const lar = await criarLar();
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO cycles (household_id, key, starts_on, ends_on) VALUES (?, '2026-09', '2026-09-11', '2026-10-08')",
      ).bind(lar.householdId),
      env.DB.prepare(
        "INSERT INTO cycles (household_id, key, starts_on, ends_on) VALUES (?, '2026-10', '2026-10-09', '2026-11-08')",
      ).bind(lar.householdId),
    ]);
    await gastar(lar, {
      movement: "compra",
      amountCents: -2000,
      descricao: "[TEST] Dia 7",
      localDate: "2026-10-07",
      ciclo: "2026-09",
    });
    await gastar(lar, {
      movement: "compra",
      amountCents: -3000,
      descricao: "[TEST] Dia 8",
      localDate: "2026-10-08",
      ciclo: "2026-09",
    });
    // Fora do ciclo anterior de verdade, mas gravada nele: sem o MIN, o dia 31 do anterior seria 11/10 e ela entraria.
    await gastar(lar, {
      movement: "compra",
      amountCents: -7000,
      descricao: "[TEST] Passou",
      localDate: "2026-10-10",
      ciclo: "2026-09",
    });
    await gastar(lar, {
      movement: "compra",
      amountCents: -100,
      descricao: "[TEST] Hoje",
      localDate: "2026-11-08",
    });

    const r = await resumo(lar, new Date("2026-11-08T15:00:00.000Z"));
    const dia = sameDayInPrevious(31, { key: "2026-09", startsOn: "2026-09-11", endsOn: "2026-10-08" });
    expect(dia).toBe("2026-10-08");
    expect(r.pace).toMatchObject({ prevSameDayDate: dia, prevSameDaySpentCents: 5000 });
  });

  it("cenário 12: saldo −570,00 com cheque especial de 570,00 soma 0 no saldo e 570,00 no cheque", async () => {
    const lar = await prepararLar(1000000);
    await env.DB.prepare(
      "UPDATE accounts SET balance_cents = -57000, overdraft_used_cents = 57000 WHERE id = ?",
    )
      .bind(lar.accountId)
      .run();
    expect((await resumo(lar)).deposit).toMatchObject({ balanceCents: 0, overdraftCents: 57000 });
  });

  it("cenário 13: banco desconectado sai do saldo e das faturas, mas as compras dele seguem no gasto", async () => {
    const lar = await prepararLar(1000000);
    const conexao = await env.DB.prepare("SELECT connection_id AS c FROM bank_items WHERE id = ?")
      .bind(lar.bankItemId)
      .first<{ c: string }>();
    const banco = crypto.randomUUID();
    const conta = crypto.randomUUID();
    const cartao = crypto.randomUUID();
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO bank_items (id, connection_id, institution_name, disconnected_at, created_at) VALUES (?, ?, '[TEST] Banco velho', '2026-10-01T00:00:00.000Z', '2026-11-10T12:00:00.000Z')",
      ).bind(banco, conexao?.c),
      env.DB.prepare(
        "INSERT INTO accounts (id, bank_item_id, kind, name, balance_cents, overdraft_used_cents, balance_at) VALUES (?, ?, 'corrente', '[TEST] Conta velha', 90000, 0, '2026-10-11T00:00:00.000Z')",
      ).bind(conta, banco),
      env.DB.prepare(
        "INSERT INTO cards (id, bank_item_id, last4, name) VALUES (?, ?, '9999', '[TEST] Cartão velho')",
      ).bind(cartao, banco),
    ]);
    await criarFatura(cartao, "2026-10", 70000);
    await env.DB.prepare(
      `INSERT INTO transactions (id, household_id, external_id, bank_item_id, account_id, card_id, movement, occurred_at, local_date,
         amount_cents, original_description, establishment_key, cycle_key, last_seen_at)
       VALUES (?, ?, '[TEST] velha', ?, NULL, ?, 'compra', '2026-10-12T12:00:00.000Z', '2026-10-12', -8000, '[TEST] Compra velha', 'x', '2026-10', '2026-10-12T12:00:00.000Z')`,
    )
      .bind(crypto.randomUUID(), lar.householdId, banco, cartao)
      .run();
    const r = await resumo(lar);
    expect(r.deposit).toMatchObject({ pendingCents: 0, balanceCents: 0, balanceBanks: ["[TEST] Banco"] });
    expect(r.spentCents).toBe(8000);
  });

  it("cenário 14: a soma da lista de pendentes = deposit.pendingCents, com fatura atrasada, conta fixa e o que não entra", async () => {
    const lar = await prepararLar(1000000);
    await criarFatura(lar.cardId, "2026-09", 150000); // atrasada, do ciclo anterior
    await criarFatura(lar.cardId, "2026-10", 90000, "fechada", "2026-10-03");
    await criarFatura(lar.cardId, "2026-10", 11111, "paga");
    await criarFatura(lar.cardId, "2026-10", 22222, "aberta");
    await criarFatura(lar.cardId, "2026-11", 33333, "fechada"); // de um ciclo futuro
    await criarConta(lar, "[TEST] Aluguel", 52400, "fixos");
    await criarConta(lar, "[TEST] Academia", 15000, "conforto", "cartao"); // a compra já está na fatura
    const r = await resumo(lar, DIA_1);

    const params = pendingPayablesParams(lar.householdId, "2026-10");
    const lista = await env.DB.prepare(pendingPayablesListSql)
      .bind(...params)
      .all<{ amount_cents: number; kind: string }>();
    const total = await env.DB.prepare(pendingPayablesTotalSql)
      .bind(...params)
      .first<{ total: number }>();
    const soma = lista.results.reduce((s, l) => s + l.amount_cents, 0);
    expect(soma).toBe(150000 + 90000 + 52400);
    expect(total?.total).toBe(soma);
    expect(r.deposit?.pendingCents).toBe(soma);
    expect(lista.results.map((l) => l.kind).sort()).toEqual(["conta", "fatura", "fatura"]);
  });

  it("cenário 15: com o balanço concluído, balanceClosedAt vem preenchido e os valores seguem calculados", async () => {
    const lar = await prepararLar(1000000);
    await ensureCycleSnapshot(comMedidor(), lar.householdId, DIA_1);
    await env.DB.prepare(
      "UPDATE cycles SET balance_closed_at = '2026-10-11T18:00:00.000Z' WHERE household_id = ? AND key = '2026-10'",
    )
      .bind(lar.householdId)
      .run();
    await env.DB.prepare("UPDATE accounts SET balance_cents = 1000 WHERE id = ?").bind(lar.accountId).run();
    const r = await resumo(lar);
    expect(r.deposit).toMatchObject({ balanceClosedAt: "2026-10-11T18:00:00.000Z", balanceCents: 1000 });
    expect(r.spendLimitCents).toBe(650000);
  });

  it("cenário 16: ciclo passado — gasto e limite do ciclo; pace, pode gastar e depósito nulos", async () => {
    const lar = await prepararLar(1000000);
    await ensureCycleSnapshot(comMedidor(), lar.householdId, DIA_1);
    await gastar(lar, {
      movement: "compra",
      amountCents: -4000,
      descricao: "[TEST] Setembro",
      localDate: "2026-09-20",
      ciclo: "2026-09",
    });
    const r = await resumo(lar, DIA_1, "2026-09");
    expect(r.cycle).toMatchObject({ key: "2026-09", isCurrent: false, daysLeft: 0 });
    expect(r).toMatchObject({
      spentCents: 4000,
      pace: null,
      canSpendTodayCents: null,
      deposit: null,
      shortfallCents: null,
      provisional: false,
      // Sem fotografia gravada (anterior à instalação): sem limite.
      spendLimitCents: null,
      limitPct: null,
    });
  });

  it("cenário 17: antes da fotografia gravada, provisional true com os números calculados", async () => {
    const lar = await prepararLar(1000000);
    await gastar(lar, { movement: "compra", amountCents: -1000, descricao: "[TEST] Compra" });
    const r = await resumo(lar, DIA_1_MADRUGADA);
    expect(r).toMatchObject({
      provisional: true,
      spendLimitCents: 650000,
      limitPct: 65,
      targetComputedOn: null,
      spentCents: 1000,
    });
    expect(r.canSpendTodayCents).not.toBeNull();
    const gravada = await env.DB.prepare(
      "SELECT target_computed_on AS t FROM cycles WHERE household_id = ? AND key = '2026-10'",
    )
      .bind(lar.householdId)
      .first<{ t: string | null }>();
    expect(gravada?.t).toBeNull();
  });

  it("cenário 18: nada de outro lar entra nas somas", async () => {
    const lar = await prepararLar(1000000);
    const outro = await criarOutroLar();
    const conexao = crypto.randomUUID();
    const banco = crypto.randomUUID();
    const conta = crypto.randomUUID();
    const cartao = crypto.randomUUID();
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO pluggy_connections (id, household_id, label, created_at) VALUES (?, ?, '[TEST] Outra', '2026-10-01T00:00:00.000Z')",
      ).bind(conexao, outro.householdId),
      env.DB.prepare(
        "INSERT INTO bank_items (id, connection_id, institution_name, created_at) VALUES (?, ?, '[TEST] Outro banco', '2026-10-01T00:00:00.000Z')",
      ).bind(banco, conexao),
      env.DB.prepare(
        "INSERT INTO accounts (id, bank_item_id, kind, name, balance_cents, overdraft_used_cents, balance_at) VALUES (?, ?, 'corrente', '[TEST] Outra conta', 77777, 5000, '2026-10-11T00:00:00.000Z')",
      ).bind(conta, banco),
      env.DB.prepare(
        "INSERT INTO cards (id, bank_item_id, last4, name) VALUES (?, ?, '4321', '[TEST] Outro cartão')",
      ).bind(cartao, banco),
    ]);
    await criarFatura(cartao, "2026-09", 88888);
    await env.DB.prepare(
      `INSERT INTO transactions (id, household_id, external_id, bank_item_id, account_id, card_id, movement, occurred_at, local_date,
         amount_cents, original_description, establishment_key, cycle_key, last_seen_at)
       VALUES (?, ?, '[TEST] outro', ?, ?, NULL, 'compra', '2026-10-12T12:00:00.000Z', '2026-10-12', -99999, '[TEST] Do outro', 'x', '2026-10', '2026-10-12T12:00:00.000Z')`,
    )
      .bind(crypto.randomUUID(), outro.householdId, banco, conta)
      .run();
    const r = await resumo(lar);
    expect(r.spentCents).toBe(0);
    expect(r.deposit).toMatchObject({ pendingCents: 0, balanceCents: 0, overdraftCents: 0 });
  });

  it("cenário 20: conta fixa no cartão entra em recurring.pendingCents e não no depósito; quando a compra chega, o pode gastar não muda", async () => {
    const lar = await prepararLar(1000000);
    const academia = await criarConta(lar, "[TEST] Academia", 15000, "conforto", "cartao");
    await ensureCycleSnapshot(comMedidor(), lar.householdId, DIA_1);
    const antes = await resumo(lar, DIA_2);
    expect(antes.recurring.pendingCents).toBe(15000);
    expect(antes.deposit?.pendingCents).toBe(0);

    await gastar(lar, {
      movement: "compra",
      amountCents: -15000,
      descricao: "[TEST] Academia",
      na: "cartao",
      localDate: "2026-10-12",
    });
    await marcarOcorrencia(academia, "2026-10", "paga");
    const depois = await resumo(lar, DIA_2);
    expect(depois.recurring.pendingCents).toBe(0);
    expect(depois.spentCents).toBe(15000);
    expect(depois.canSpendTodayCents).toBe(antes.canSpendTodayCents);
  });
});

describe("custo e rota", () => {
  it("o resumo soma 1 ida ao D1 (o batch de leituras) ao custo do ensureCycleSnapshot, com e sem a fotografia gravada", async () => {
    const lar = await prepararLar(1000000);
    await criarConta(lar, "[TEST] Aluguel", 52400, "fixos");
    await ensureCycleSnapshot(comMedidor(), lar.householdId, DIA_1); // cria as ocorrências e grava
    const desgravar = () =>
      env.DB.prepare(
        "UPDATE cycles SET target_computed_on = NULL, prev_income_cents = NULL, recurring_cents = NULL WHERE household_id = ? AND key = '2026-10'",
      )
        .bind(lar.householdId)
        .run();
    const idas = async (fn: (db: Db) => Promise<unknown>): Promise<number> => {
      const medidor = newMeter();
      await fn(comMedidor(medidor));
      return medidor.calls;
    };
    await desgravar();
    const soEnsureSem = await idas((db) => ensureCycleSnapshot(db, lar.householdId, DIA_1));
    await desgravar();
    const resumoSem = await idas((db) => getCycleSummary(db, lar.householdId, { now: DIA_1 }));
    const soEnsureCom = await idas((db) => ensureCycleSnapshot(db, lar.householdId, DIA_1));
    const resumoCom = await idas((db) => getCycleSummary(db, lar.householdId, { now: DIA_1 }));
    expect(resumoSem).toBe(soEnsureSem + 1);
    expect(resumoCom).toBe(soEnsureCom + 1);
  });

  it("a rota devolve o mesmo objeto da função; sem sessão, 401; chave inválida, 400; ciclo futuro ou inexistente, 404", async () => {
    const lar = await prepararLar(1656870);
    await ensureCalendar(comMedidor(), lar.householdId, "2026-10-15", "2026-12-31");
    const app = createApp({
      resolveSession: async () => ({ memberId: lar.memberId, householdId: lar.householdId }),
      agora: () => DIA_2,
    });
    await aquecerOPortao(app);
    const resposta = await callApi(app, "GET", "/api/cycle/summary");
    expect(resposta.status).toBe(200);
    expect(await resposta.json()).toEqual(comoJson(await resumo(lar, DIA_2)));

    const passado = await callApi(app, "GET", "/api/cycle/summary?cycleKey=2026-09");
    expect(((await passado.json()) as { cycle: { isCurrent: boolean } }).cycle.isCurrent).toBe(false);

    const invalida = await callApi(app, "GET", "/api/cycle/summary?cycleKey=2026-9");
    expect(invalida.status).toBe(400);
    expect(((await invalida.json()) as { error: string }).error).toBe("validacao");
    for (const chave of ["2026-11", "1999-01"]) {
      const r = await callApi(app, "GET", `/api/cycle/summary?cycleKey=${chave}`);
      expect(r.status).toBe(404);
      expect(await r.json()).toEqual({ error: "ciclo_inexistente", message: "Esse ciclo ainda não existe." });
    }

    const semSessao = createApp({ agora: () => DIA_2 });
    expect((await callApi(semSessao, "GET", "/api/cycle/summary")).status).toBe(401);
    expect((await criarOutroLar()).householdId).toBeTruthy();
  });
});

describe("último dia do ciclo", () => {
  it("cenário 5: no último dia, daysLeft é 1 e o pode gastar = limite − gasto − pendentes", async () => {
    const lar = await prepararLar(1000000);
    const r = await resumo(lar, ULTIMO_DIA);
    expect(r.cycle.daysLeft).toBe(1);
    expect(r.canSpendTodayCents).toBe(r.remainingCents);
  });
});
