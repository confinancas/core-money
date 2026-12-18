import { env } from "cloudflare:test";
import type { Hono } from "hono";
import { beforeEach, describe, expect, it } from "vitest";
import {
  RespostaDasContasSchema,
  RespostaDoBalancoSchema,
  ResumoDoDepositoSchema,
} from "../../../src/shared/api/payables";
import { createApp } from "../../../src/worker/app";
import { ensureCalendar } from "../../../src/worker/cycle/calendar";
import { createDb } from "../../../src/worker/db/client";
import { newMeter } from "../../../src/worker/db/metered-d1";
import type { AppEnv } from "../../../src/worker/env";
import { aquecerOPortao, callApi, semearPronto } from "../helpers/app";
import { AGORA, criarLar, criarOutroLar, inserirTransacao, type Lar } from "../helpers/regras";

// Contas do mês (TASK-0405): GET /api/cycle/payables, o balanço e as ações sobre a ocorrência da conta fixa. Tudo
// [TEST]. Hoje é 10/11/2026, no ciclo 2026-10 (11/10 a 10/11); o anterior é 2026-09.

beforeEach(async () => {
  await semearPronto(env.DB);
  await aquecerOPortao(createApp({}));
});

const appDoLar = (lar: { householdId: string; memberId: string }): Hono<AppEnv> =>
  createApp({ resolveSession: async () => lar, agora: () => new Date(AGORA) });

const ID = (n: string) => `[TEST] ${n}`;

async function fatura(
  cardId: string,
  id: string,
  ciclo: string,
  status: string,
  valor: number,
  due: string,
  paidOn: string | null = null,
) {
  await env.DB.prepare(
    "INSERT INTO bills (id, card_id, closes_on, due_on, amount_cents, status, paid_on, cycle_key) VALUES (?, ?, '2026-10-03', ?, ?, ?, ?, ?)",
  )
    .bind(id, cardId, due, valor, status, paidOn, ciclo)
    .run();
}

async function conta(lar: Lar, nome: string, forma: string, valor: number): Promise<string> {
  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO fixed_bills (id, household_id, name, amount_cents, due_day, payment_method, source, spend_type)
     VALUES (?, ?, ?, ?, 19, ?, 'manual', 'fixos')`,
  )
    .bind(id, lar.householdId, nome, valor, forma)
    .run();
  return id;
}

async function ocorrencia(
  billId: string,
  ciclo: string,
  valor: number,
  status = "pendente",
  paidOn: string | null = null,
  paidTx: string | null = null,
): Promise<string> {
  const id = crypto.randomUUID();
  await env.DB.prepare(
    `INSERT INTO fixed_bill_occurrences (id, fixed_bill_id, cycle_key, due_on, expected_cents, paid_transaction_id, paid_on, status)
     VALUES (?, ?, ?, '2026-10-19', ?, ?, ?, ?)`,
  )
    .bind(id, billId, ciclo, valor, paidTx, paidOn, status)
    .run();
  return id;
}

const calendario = (lar: Lar) =>
  ensureCalendar(createDb(env.DB, newMeter()), lar.householdId, "2026-09-01", "2026-11-30");

const lerContas = async (lar: Lar) =>
  RespostaDasContasSchema.parse(await (await callApi(appDoLar(lar), "GET", "/api/cycle/payables")).json());
const lerResumo = async (lar: Lar) =>
  ResumoDoDepositoSchema.parse(await (await callApi(appDoLar(lar), "GET", "/api/cycle/summary")).json());

describe("saldo negativo no depósito (TASK-0225)", () => {
  it("conta corrente com saldo negativo conta como cheque especial usado, e o uso à parte não soma de novo", async () => {
    const lar = await criarLar();
    await calendario(lar);
    await env.DB.prepare("UPDATE accounts SET balance_cents = -236149, overdraft_used_cents = 0 WHERE id = ?")
      .bind(lar.accountId)
      .run();
    expect((await lerResumo(lar)).deposit).toMatchObject({ balanceCents: 0, overdraftCents: 236_149 });

    await env.DB.prepare(
      "UPDATE accounts SET balance_cents = -57000, overdraft_used_cents = 57000 WHERE id = ?",
    )
      .bind(lar.accountId)
      .run();
    expect((await lerResumo(lar)).deposit).toMatchObject({ balanceCents: 0, overdraftCents: 57_000 });

    // Corrente encerrada: não veio na última leitura do banco, e o saldo antigo sai da soma.
    await env.DB.prepare(
      "INSERT INTO accounts (id, bank_item_id, kind, name, balance_cents, overdraft_used_cents, balance_at) VALUES ('[TEST] encerrada', ?, 'corrente', '[TEST] Encerrada', 90000, 0, '2026-10-01T03:00:00.000Z')",
    )
      .bind(lar.bankItemId)
      .run();
    expect((await lerResumo(lar)).deposit).toMatchObject({ balanceCents: 0, overdraftCents: 57_000 });
  });
});

describe("GET /api/cycle/payables", () => {
  it("fatura fechada com outra mais nova, fechada ou paga, sai da lista e do depósito (TASK-0224)", async () => {
    const lar = await criarLar();
    await calendario(lar);
    const fechaEm = (id: string, dia: string) =>
      env.DB.prepare("UPDATE bills SET closes_on = ? WHERE id = ?").bind(dia, id).run();
    await fatura(lar.cardId, ID("velha"), "2026-09", "fechada", 3_580, "2026-09-19");
    await fechaEm(ID("velha"), "2026-09-10");
    // Nem a sintética mais nova do mesmo cartão nem a fatura mais nova de outro cartão escondem a do banco.
    const outroCartao = crypto.randomUUID();
    await env.DB.prepare(
      "INSERT INTO cards (id, bank_item_id, last4, name) VALUES (?, ?, '5678', '[TEST] Cartão 2')",
    )
      .bind(outroCartao, lar.bankItemId)
      .run();
    await fatura(outroCartao, ID("do-outro"), "2026-09", "paga", 100, "2026-10-09", "2026-10-09");
    await fatura(lar.cardId, "sint:[TEST]:2026-10-12", "2026-10", "fechada", 0, "2026-10-19");
    await fechaEm("sint:[TEST]:2026-10-12", "2026-10-12");
    const comASintetica = await lerContas(lar);
    expect(comASintetica.pending.map((p) => p.id)).toContain(ID("velha"));
    expect((await lerResumo(lar)).deposit?.pendingCents).toBe(3_580);
    await env.DB.prepare("DELETE FROM bills WHERE id = 'sint:[TEST]:2026-10-12'").run();

    await fatura(lar.cardId, ID("nova"), "2026-10", "fechada", 20_000, "2026-10-19");
    await fechaEm(ID("nova"), "2026-10-10");
    expect((await lerContas(lar)).pending.map((p) => p.id)).toEqual([ID("nova")]);
    expect((await lerResumo(lar)).deposit?.pendingCents).toBe(20_000);

    await env.DB.prepare("UPDATE bills SET status = 'paga', paid_on = '2026-10-19' WHERE id = ?")
      .bind(ID("nova"))
      .run();
    expect((await lerContas(lar)).pending).toEqual([]);
    expect((await lerResumo(lar)).deposit?.pendingCents).toBe(0);
  });

  it("cenários 1, 4, 8 e 12: pendentes, pagas, fatura aberta fora, conta no cartão fora do depósito e a invariante", async () => {
    const lar = await criarLar();
    await calendario(lar);
    await env.DB.prepare(
      "UPDATE accounts SET balance_cents = 112000, overdraft_used_cents = 57000 WHERE id = ?",
    )
      .bind(lar.accountId)
      .run();
    const cartao2 = crypto.randomUUID();
    await env.DB.prepare(
      "INSERT INTO cards (id, bank_item_id, last4, name) VALUES (?, ?, '5678', '[TEST] Cartão 2')",
    )
      .bind(cartao2, lar.bankItemId)
      .run();
    await fatura(lar.cardId, ID("f-outubro"), "2026-10", "fechada", 198000, "2026-10-15");
    await fatura(lar.cardId, ID("f-setembro"), "2026-09", "fechada", 50000, "2026-09-15");
    await fatura(lar.cardId, ID("f-aberta"), "2026-10", "aberta", 70000, "2026-11-15");
    await fatura(cartao2, ID("f-paga"), "2026-10", "paga", 30000, "2026-10-20", "2026-10-20");
    await fatura(cartao2, ID("f-paga-janela"), "2026-09", "paga", 11000, "2026-10-10", "2026-10-14");
    await fatura(cartao2, ID("f-paga-fora"), "2026-09", "paga", 22000, "2026-10-01", "2026-10-05");

    const vivo = await conta(lar, "Vivo", "boleto", 12990);
    const energia = await conta(lar, "Energia", "pix", 27990);
    const academia = await conta(lar, "Academia", "cartao", 15000);
    const aluguel = await conta(lar, "Aluguel", "boleto", 220000);
    const extrato = await inserirTransacao(lar, {
      movement: "boleto",
      amountCents: -221000,
      descricao: "[TEST] ALUGUEL",
      localDate: "2026-10-12",
    });
    await env.DB.prepare("UPDATE transactions SET fixed_bill_id = ?, cycle_key = '2026-10' WHERE id = ?")
      .bind(aluguel, extrato)
      .run();
    await ocorrencia(vivo, "2026-10", 12990);
    const oe = await ocorrencia(energia, "2026-10", 27990);
    await env.DB.prepare("UPDATE fixed_bill_occurrences SET due_on = '2026-10-22' WHERE id = ?")
      .bind(oe)
      .run();
    await ocorrencia(academia, "2026-10", 15000);
    await ocorrencia(aluguel, "2026-10", 220000, "paga", "2026-10-12", extrato);
    const aMao = await conta(lar, "Condomínio", "boleto", 90000);
    await ocorrencia(aMao, "2026-10", 90000, "paga", "2026-10-13");

    const r = await lerContas(lar);
    expect(r.cycle).toEqual({ key: "2026-10", startsOn: "2026-10-11", endsOn: "2026-11-10" });
    // Pendentes por vencimento: a fatura atrasada, a do ciclo, as contas; a do cartão por último.
    expect(r.pending.map((p) => [p.kind, p.label, p.amountCents])).toEqual([
      ["fatura", "Fatura [TEST] Banco · final 1234", 50000],
      ["fatura", "Fatura [TEST] Banco · final 1234", 198000],
      ["conta", "Vivo", 12990],
      ["conta", "Energia", 27990],
      ["conta", "Academia", 15000],
    ]);
    expect(r.pending.some((p) => p.kind === "fatura" && p.amountCents === 70000)).toBe(false);
    const doCartao = r.pending.find((p) => p.kind === "conta" && p.paymentMethod === "cartao");
    expect(doCartao).toMatchObject({ estimated: true, amountCents: 15000 });
    expect(r.paid.map((p) => [p.kind, p.label, p.paidOn, p.amountCents])).toEqual([
      ["fatura", "Fatura [TEST] Banco · final 5678", "2026-10-20", 30000],
      ["fatura", "Fatura [TEST] Banco · final 5678", "2026-10-14", 11000],
      ["conta", "Condomínio", "2026-10-13", 90000],
      ["conta", "Aluguel", "2026-10-12", 221000],
    ]);
    expect(r.paid.find((p) => p.kind === "conta" && p.label === "Aluguel")).toMatchObject({ matched: true });
    expect(r.paid.find((p) => p.kind === "conta" && p.label === "Condomínio")).toMatchObject({
      matched: false,
    });
    expect(r.counts).toEqual({ pending: 5, paid: 4, total: 9 });

    // A invariante: sem a conta no cartão, a soma das pendentes é o `pendingCents` do depósito.
    const soma = r.pending
      .filter((p) => !(p.kind === "conta" && p.paymentMethod === "cartao"))
      .reduce((s, p) => s + p.amountCents, 0);
    const resumo = await lerResumo(lar);
    expect(soma).toBe(288980);
    expect(resumo.deposit?.pendingCents).toBe(soma);
    expect(resumo.deposit?.neededCents).toBe(soma - 112000 + 57000);
  });

  it("conta fixa arquivada e dispensada não aparecem; ocorrências do ciclo nascem na leitura", async () => {
    const lar = await criarLar();
    await calendario(lar);
    const arquivada = await conta(lar, "Gás", "boleto", 5000);
    await ocorrencia(arquivada, "2026-10", 5000);
    await env.DB.prepare("UPDATE fixed_bills SET archived_at = ? WHERE id = ?").bind(AGORA, arquivada).run();
    const dispensada = await conta(lar, "Água", "boleto", 6000);
    await ocorrencia(dispensada, "2026-10", 6000, "dispensada");
    await conta(lar, "Internet", "boleto", 9000);
    const r = await lerContas(lar);
    expect(r.pending.map((p) => p.label)).toEqual(["Internet"]);
    expect((await lerResumo(lar)).deposit?.pendingCents).toBe(9000);
  });

  it("cenário 11: sem sessão, 401", async () => {
    expect((await callApi(createApp({}), "GET", "/api/cycle/payables")).status).toBe(401);
    expect((await callApi(createApp({}), "POST", "/api/cycle/balance")).status).toBe(401);
  });
});

describe("balanço do ciclo", () => {
  it("cenários 2 e 3: concluir grava, é idempotente entre os dois parceiros, e desfazer apaga", async () => {
    const lar = await criarLar();
    await calendario(lar);
    await lerResumo(lar); // a fotografia do ciclo nasce na leitura do resumo
    const app = appDoLar(lar);
    const [a, b] = await Promise.all([
      callApi(app, "POST", "/api/cycle/balance"),
      callApi(app, "POST", "/api/cycle/balance"),
    ]);
    const va = RespostaDoBalancoSchema.parse(await a.json()).balanceClosedAt;
    const vb = RespostaDoBalancoSchema.parse(await b.json()).balanceClosedAt;
    expect(va).toBe(AGORA);
    expect(vb).toBe(va);
    expect((await lerResumo(lar)).deposit?.balanceClosedAt).toBe(va);
    const gravado = await env.DB.prepare(
      "SELECT balance_closed_at AS v FROM cycles WHERE household_id = ? AND key = '2026-10'",
    )
      .bind(lar.householdId)
      .first<{ v: string | null }>();
    expect(gravado?.v).toBe(va);

    const outro = await callApi(
      createApp({ resolveSession: async () => lar, agora: () => new Date("2026-11-10T20:00:00.000Z") }),
      "POST",
      "/api/cycle/balance",
    );
    expect(await outro.json()).toEqual({ balanceClosedAt: va });

    const desfeito = await callApi(app, "DELETE", "/api/cycle/balance");
    expect(await desfeito.json()).toEqual({ balanceClosedAt: null });
    expect((await lerResumo(lar)).deposit?.balanceClosedAt).toBeNull();
  });

  it("409 sem fotografia", async () => {
    const lar = await criarLar();
    await calendario(lar);
    const r = await callApi(appDoLar(lar), "POST", "/api/cycle/balance");
    expect(r.status).toBe(409);
    expect(await r.json()).toMatchObject({ error: "ciclo_sem_fotografia" });
    expect((await callApi(appDoLar(lar), "DELETE", "/api/cycle/balance")).status).toBe(409);
  });
});

describe("ações sobre a ocorrência da conta fixa", () => {
  it("cenário 6: marcar à mão leva para Pagas e tira do depósito; desfazer devolve", async () => {
    const lar = await criarLar();
    await calendario(lar);
    const energia = await conta(lar, "Energia", "pix", 27990);
    const id = await ocorrencia(energia, "2026-10", 27990);
    const app = appDoLar(lar);
    const pago = await callApi(app, "POST", `/api/fixed-bill-occurrences/${id}/paid`, {
      paidOn: "2026-10-18",
    });
    expect(pago.status).toBe(200);
    expect(await pago.json()).toMatchObject({
      kind: "conta",
      id,
      fixedBillId: energia,
      paidOn: "2026-10-18",
      matched: false,
      amountCents: 27990,
    });
    let r = await lerContas(lar);
    expect(r.pending).toEqual([]);
    expect(r.paid[0]).toMatchObject({ label: "Energia", paidOn: "2026-10-18", matched: false });
    expect((await lerResumo(lar)).deposit?.pendingCents).toBe(0);

    expect((await callApi(app, "DELETE", `/api/fixed-bill-occurrences/${id}/paid`)).status).toBe(200);
    r = await lerContas(lar);
    expect(r.pending).toHaveLength(1);
    expect((await lerResumo(lar)).deposit?.pendingCents).toBe(27990);

    // Sem corpo, a data é hoje (10/11).
    const hoje = await callApi(app, "POST", `/api/fixed-bill-occurrences/${id}/paid`);
    expect(await hoje.json()).toMatchObject({ paidOn: "2026-11-10" });
    for (const paidOn of ["2026-02-31", "ontem"]) {
      const r2 = await callApi(app, "POST", `/api/fixed-bill-occurrences/${id}/paid`, { paidOn });
      expect(r2.status).toBe(400);
    }
  });

  it("cenário 7: conta conferida no extrato não desfaz (409) nem dispensa, e não muda", async () => {
    const lar = await criarLar();
    await calendario(lar);
    const vivo = await conta(lar, "Vivo", "boleto", 12990);
    const extrato = await inserirTransacao(lar, {
      movement: "boleto",
      amountCents: -12990,
      descricao: "[TEST] VIVO",
      localDate: "2026-10-19",
    });
    await env.DB.prepare("UPDATE transactions SET fixed_bill_id = ?, cycle_key = '2026-10' WHERE id = ?")
      .bind(vivo, extrato)
      .run();
    const id = await ocorrencia(vivo, "2026-10", 12990, "paga", "2026-10-19", extrato);
    const app = appDoLar(lar);
    for (const [metodo, caminho] of [
      ["DELETE", "paid"],
      ["POST", "skip"],
      ["POST", "paid"],
    ] as const) {
      const r = await callApi(app, metodo, `/api/fixed-bill-occurrences/${id}/${caminho}`);
      expect(r.status).toBe(409);
      expect(await r.json()).toMatchObject({
        error: "conferida_no_extrato",
        message: "Esta conta foi conferida no extrato.",
      });
    }
    const linha = await env.DB.prepare(
      "SELECT status, paid_transaction_id AS t FROM fixed_bill_occurrences WHERE id = ?",
    )
      .bind(id)
      .first();
    expect(linha).toEqual({ status: "paga", t: extrato });
  });

  it("cenário 12: conta no cartão não marca como paga (422)", async () => {
    const lar = await criarLar();
    await calendario(lar);
    const academia = await conta(lar, "Academia", "cartao", 15000);
    const id = await ocorrencia(academia, "2026-10", 15000);
    const r = await callApi(appDoLar(lar), "POST", `/api/fixed-bill-occurrences/${id}/paid`);
    expect(r.status).toBe(422);
    expect(await r.json()).toMatchObject({ error: "conta_no_cartao" });
  });

  it("cenário 13: 'não tem neste mês' sai da lista e do depósito, e um pagamento que chega depois a deixa paga", async () => {
    const lar = await criarLar();
    await calendario(lar);
    const vivo = await conta(lar, "Vivo", "boleto", 12990);
    const id = await ocorrencia(vivo, "2026-10", 12990);
    const app = appDoLar(lar);
    const r = await callApi(app, "POST", `/api/fixed-bill-occurrences/${id}/skip`);
    expect(await r.json()).toEqual({ id, status: "dispensada" });
    expect((await lerContas(lar)).counts.total).toBe(0);
    expect((await lerResumo(lar)).deposit?.pendingCents).toBe(0);

    const pagamento = await inserirTransacao(lar, {
      movement: "boleto",
      amountCents: -13500,
      descricao: "[TEST] PAGTO VIVO",
      localDate: "2026-10-20",
    });
    await env.DB.prepare("UPDATE transactions SET cycle_key = '2026-10' WHERE id = ?").bind(pagamento).run();
    const marca = await callApi(app, "PUT", `/api/transactions/${pagamento}/fixed-bill`, {
      fixedBillId: vivo,
    });
    expect(marca.status).toBe(200);
    const depois = await lerContas(lar);
    expect(depois.pending).toEqual([]);
    expect(depois.paid[0]).toMatchObject({
      label: "Vivo",
      paidOn: "2026-10-20",
      matched: true,
      amountCents: 13500,
    });
  });

  it("cenário 11: ocorrência de outro lar responde 404 e não muda", async () => {
    const lar = await criarLar();
    await calendario(lar);
    const outro = await criarOutroLar();
    const bill = crypto.randomUUID();
    await env.DB.prepare(
      "INSERT INTO fixed_bills (id, household_id, name, amount_cents, due_day, payment_method, source) VALUES (?, ?, '[TEST] Alheia', 100, 5, 'boleto', 'manual')",
    )
      .bind(bill, outro.householdId)
      .run();
    const id = await ocorrencia(bill, "2026-10", 100);
    const app = appDoLar(lar);
    for (const [metodo, caminho] of [
      ["POST", "paid"],
      ["DELETE", "paid"],
      ["POST", "skip"],
    ] as const) {
      expect((await callApi(app, metodo, `/api/fixed-bill-occurrences/${id}/${caminho}`)).status).toBe(404);
    }
    expect((await callApi(app, "POST", "/api/fixed-bill-occurrences/nao-existe/skip")).status).toBe(404);
    const linha = await env.DB.prepare("SELECT status FROM fixed_bill_occurrences WHERE id = ?")
      .bind(id)
      .first();
    expect(linha).toEqual({ status: "pendente" });
  });
});
