import { env } from "cloudflare:test";
import type { Hono } from "hono";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../../src/worker/app";
import { processNewTransactions } from "../../../src/worker/categorization/pipeline";
import { assignCycleKeys, ensureCalendar } from "../../../src/worker/cycle/calendar";
import { createDb, type Db } from "../../../src/worker/db/client";
import { newMeter } from "../../../src/worker/db/metered-d1";
import type { AppEnv } from "../../../src/worker/env";
import { linkKnownPayments } from "../../../src/worker/fixed-bills/matcher";
import {
  ensureOccurrences,
  setOccurrencePaid,
  setOccurrencePending,
  setOccurrenceSkipped,
} from "../../../src/worker/fixed-bills/service";
import { aquecerOPortao, callApi, semearPronto } from "../helpers/app";
import {
  AGORA,
  categoriaDoLar,
  contar,
  criarLar,
  criarOutroLar,
  inserirTransacao,
  type Lar,
  lerTransacao,
  type TransacaoSemente,
} from "../helpers/regras";

// Contas fixas (TASK-0406): CRUD, marcar e desmarcar, reconhecer os próximos pelo pipeline, previsão e lista de
// pagamentos. Hoje é 10/11/2026: o ciclo atual é 11/10 a 10/11 (chave 2026-10) e o anterior, 11/09 a 10/10 (2026-09).

beforeEach(async () => {
  await semearPronto(env.DB);
  await aquecerOPortao(createApp({}));
});

const appDoLar = (lar: { householdId: string; memberId: string }): Hono<AppEnv> =>
  createApp({ resolveSession: async () => lar, agora: () => new Date(AGORA) });
// Segundo lar com banco, conta e cartão (criarLar só aceita um lar por instalação).
async function segundoLar(): Promise<Lar> {
  const { householdId, memberId } = await criarOutroLar();
  const [conexao, banco, conta, cartao] = [1, 2, 3, 4].map(() => crypto.randomUUID());
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO pluggy_connections (id, household_id, label, created_at) VALUES (?, ?, '[TEST] Conexão 2', ?)",
    ).bind(conexao, householdId, AGORA),
    env.DB.prepare(
      "INSERT INTO bank_items (id, connection_id, institution_name, created_at) VALUES (?, ?, '[TEST] Banco 2', ?)",
    ).bind(banco, conexao, AGORA),
    env.DB.prepare(
      "INSERT INTO accounts (id, bank_item_id, kind, name, balance_cents, overdraft_used_cents, balance_at) VALUES (?, ?, 'corrente', '[TEST] Conta 2', 0, 0, ?)",
    ).bind(conta, banco, AGORA),
    env.DB.prepare(
      "INSERT INTO cards (id, bank_item_id, last4, name) VALUES (?, ?, '9999', '[TEST] Cartão 2')",
    ).bind(cartao, banco),
  ]);
  return {
    householdId,
    memberId,
    bankItemId: banco as string,
    accountId: conta as string,
    cardId: cartao as string,
  };
}
const db = () => createDb(env.DB, newMeter());

// Uma transação com o ciclo atribuído, como a importação deixa.
async function saida(lar: Lar, t: Partial<TransacaoSemente> & { descricao: string }): Promise<string> {
  const id = await inserirTransacao(lar, {
    movement: "boleto",
    amountCents: -13100,
    localDate: "2026-10-20",
    ...t,
  });
  await ensureCalendar(db(), lar.householdId, "2026-09-01", "2026-11-30");
  await assignCycleKeys(db(), lar.householdId, [id]);
  return id;
}

const marcar = (
  lar: Pick<Lar, "householdId" | "memberId">,
  id: string,
  corpo: unknown = { fixedBillId: "nova" },
) => callApi(appDoLar(lar), "PUT", `/api/transactions/${id}/fixed-bill`, corpo);

type LinhaDaConta = {
  id: string;
  name: string;
  payment_method: string;
  due_day: number | null;
  amount_cents: number;
  match_scope: string | null;
  match_value: string | null;
  remind_3_days: number;
  archived_at: string | null;
  source: string;
};
const contas = async (lar: Lar): Promise<LinhaDaConta[]> =>
  (
    await env.DB.prepare("SELECT * FROM fixed_bills WHERE household_id = ? ORDER BY name")
      .bind(lar.householdId)
      .all()
  ).results as LinhaDaConta[];

type Ocorrencia = {
  cycle_key: string;
  due_on: string | null;
  expected_cents: number;
  paid_transaction_id: string | null;
  paid_on: string | null;
  status: string;
};
const ocorrencias = async (billId: string): Promise<Ocorrencia[]> =>
  (
    await env.DB.prepare("SELECT * FROM fixed_bill_occurrences WHERE fixed_bill_id = ? ORDER BY cycle_key")
      .bind(billId)
      .all()
  ).results as Ocorrencia[];
const ligada = async (id: string): Promise<string | null> =>
  (
    await env.DB.prepare("SELECT fixed_bill_id AS f FROM transactions WHERE id = ?")
      .bind(id)
      .first<{ f: string | null }>()
  )?.f ?? null;

const corpoDaConta = {
  name: "Vivo",
  amountCents: 12990,
  dueDay: 18,
  paymentMethod: "boleto",
  categoryId: null,
  spendType: "fixos",
  remind3Days: true,
};

describe("CRUD das contas fixas", () => {
  it("cenário 1: cria à mão e a ocorrência do ciclo vence em 18/10 esperando 129,90", async () => {
    const lar = await criarLar();
    const resposta = await callApi(appDoLar(lar), "POST", "/api/fixed-bills", corpoDaConta);
    expect(resposta.status).toBe(201);
    const corpo = (await resposta.json()) as {
      fixedBill: { id: string; source: string };
      occurrence: unknown;
    };
    expect(corpo.fixedBill.source).toBe("manual");
    expect(corpo.occurrence).toEqual({
      cycleKey: "2026-10",
      dueOn: "2026-10-18",
      expectedCents: 12990,
      status: "pendente",
    });
    expect(await ocorrencias(corpo.fixedBill.id)).toHaveLength(1);
  });

  it("lista, lê e devolve 404 de outro lar (cenário 19)", async () => {
    const lar = await criarLar();
    const outro = await criarOutroLar();
    const criada = (await (
      await callApi(appDoLar(lar), "POST", "/api/fixed-bills", corpoDaConta)
    ).json()) as {
      fixedBill: { id: string };
    };
    const id = criada.fixedBill.id;
    const lista = (await (await callApi(appDoLar(lar), "GET", "/api/fixed-bills")).json()) as {
      fixedBills: { id: string; matchLabel: string | null }[];
    };
    expect(lista.fixedBills.map((c) => c.id)).toEqual([id]);
    expect((await callApi(appDoLar(lar), "GET", `/api/fixed-bills/${id}`)).status).toBe(200);
    for (const [metodo, corpo] of [
      ["GET", undefined],
      ["PATCH", { name: "X" }],
      ["DELETE", undefined],
    ] as const) {
      expect((await callApi(appDoLar(outro), metodo, `/api/fixed-bills/${id}`, corpo)).status).toBe(404);
    }
    expect(
      ((await (await callApi(appDoLar(outro), "GET", "/api/fixed-bills")).json()) as { fixedBills: [] })
        .fixedBills,
    ).toEqual([]);
    const tx = await saida(lar, { descricao: "[TEST] PAGTO X" });
    expect((await marcar(outro, tx, { fixedBillId: id })).status).toBe(404);
  });

  it("recusa cada campo inválido com 422 invalid_<campo>", async () => {
    const lar = await criarLar();
    const outro = await criarOutroLar();
    const casos: [Record<string, unknown>, string, string][] = [
      [{ name: "  " }, "invalid_name", "Dê um nome para a conta."],
      [{ name: "x".repeat(61) }, "invalid_name", "Dê um nome para a conta."],
      [{ amountCents: 0 }, "invalid_amountCents", "Informe o valor."],
      [{ amountCents: 100_000_001 }, "invalid_amountCents", "Informe o valor."],
      [{ amountCents: 10.5 }, "invalid_amountCents", "Informe o valor."],
      [{ dueDay: 0 }, "invalid_dueDay", "Informe um dia de 1 a 31."],
      [{ dueDay: 32 }, "invalid_dueDay", "Informe um dia de 1 a 31."],
      [{ paymentMethod: "dinheiro" }, "invalid_paymentMethod", "Escolha como você paga."],
      [{ paymentMethod: "cartao" }, "invalid_dueDay", "Informe um dia de 1 a 31."],
      [
        { paymentMethod: "cartao", dueDay: null, spendType: "metas" },
        "invalid_spendType",
        "Escolha um tipo de gasto.",
      ],
      [{ spendType: "outro" }, "invalid_spendType", "Escolha um tipo de gasto."],
      [{ categoryId: "nao-existe" }, "invalid_categoryId", "Escolha uma categoria."],
      [{ categoryId: categoriaDoLar(outro, "mercado") }, "invalid_categoryId", "Escolha uma categoria."],
    ];
    for (const [parte, codigo, mensagem] of casos) {
      const resposta = await callApi(appDoLar(lar), "POST", "/api/fixed-bills", {
        ...corpoDaConta,
        ...parte,
      });
      expect(resposta.status, codigo).toBe(422);
      expect(await resposta.json()).toMatchObject({ error: codigo, message: mensagem });
    }
    expect(await contar("SELECT COUNT(*) AS total FROM fixed_bills")).toBe(0);
  });

  it("cartão nasce sem vencimento e sem aviso; Dinheiro guardado vale fora do cartão", async () => {
    const lar = await criarLar();
    const cartao = await callApi(appDoLar(lar), "POST", "/api/fixed-bills", {
      ...corpoDaConta,
      paymentMethod: "cartao",
      dueDay: null,
    });
    expect(cartao.status).toBe(201);
    const corpo = (await cartao.json()) as {
      fixedBill: { dueDay: null; remind3Days: boolean };
      occurrence: { dueOn: null };
    };
    expect(corpo.fixedBill).toMatchObject({ dueDay: null, remind3Days: false });
    expect(corpo.occurrence.dueOn).toBeNull();
    const guardado = await callApi(appDoLar(lar), "POST", "/api/fixed-bills", {
      ...corpoDaConta,
      name: "Aporte",
      spendType: "investimentos",
    });
    expect(guardado.status).toBe(201);
  });

  it("cenário 14: editar o dia recalcula a pendente; arquivar tira a pendente, mantém as pagas e não reconhece mais", async () => {
    const lar = await criarLar();
    const id = (
      (await (await callApi(appDoLar(lar), "POST", "/api/fixed-bills", corpoDaConta)).json()) as {
        fixedBill: { id: string };
      }
    ).fixedBill.id;
    const edicao = await callApi(appDoLar(lar), "PATCH", `/api/fixed-bills/${id}`, { dueDay: 20 });
    expect(edicao.status).toBe(200);
    expect((await ocorrencias(id))[0]?.due_on).toBe("2026-10-20");
    expect((await callApi(appDoLar(lar), "PATCH", `/api/fixed-bills/${id}`, { dueDay: 99 })).status).toBe(
      422,
    );

    // Uma conta marcada, com a ocorrência paga no ciclo atual.
    const tx = await saida(lar, { descricao: "[TEST] PAGTO ARQ" });
    const marcada = (await (await marcar(lar, tx)).json()) as { fixedBill: { id: string } };
    const arquivar = await callApi(appDoLar(lar), "DELETE", `/api/fixed-bills/${marcada.fixedBill.id}`);
    expect(arquivar.status).toBe(200);
    expect((await ocorrencias(marcada.fixedBill.id)).map((o) => o.status)).toEqual(["paga"]);
    // Arquivada: não responde mais, e a próxima igual não é reconhecida.
    expect((await callApi(appDoLar(lar), "GET", `/api/fixed-bills/${marcada.fixedBill.id}`)).status).toBe(
      404,
    );
    const proxima = await saida(lar, { descricao: "[TEST] PAGTO ARQ", localDate: "2026-10-25" });
    await processNewTransactions(db(), lar.householdId, [proxima], AGORA);
    expect(await ligada(proxima)).toBeNull();
    // A conta editada à mão e arquivada: a pendente do ciclo atual some.
    await callApi(appDoLar(lar), "DELETE", `/api/fixed-bills/${id}`);
    expect(await ocorrencias(id)).toEqual([]);
  });

  it("cenário 17: arquivar enquanto a outra pessoa edita não deixa pendente de conta arquivada", async () => {
    const lar = await criarLar();
    const id = (
      (await (await callApi(appDoLar(lar), "POST", "/api/fixed-bills", corpoDaConta)).json()) as {
        fixedBill: { id: string };
      }
    ).fixedBill.id;
    const [edicao, arquivo] = await Promise.all([
      callApi(appDoLar(lar), "PATCH", `/api/fixed-bills/${id}`, { dueDay: 25 }),
      callApi(appDoLar(lar), "DELETE", `/api/fixed-bills/${id}`),
    ]);
    expect([200, 404]).toContain(edicao.status);
    expect(arquivo.status).toBe(200);
    // A edição depois do arquivamento não reabre nada.
    expect((await callApi(appDoLar(lar), "PATCH", `/api/fixed-bills/${id}`, { dueDay: 26 })).status).toBe(
      404,
    );
    expect(
      await contar("SELECT COUNT(*) AS total FROM fixed_bill_occurrences WHERE status = 'pendente'"),
    ).toBe(0);
    expect((await contas(lar))[0]?.archived_at).not.toBeNull();
  });
});

describe("marcar e desmarcar", () => {
  it("cenário 4: marca um boleto e a conta nasce com a forma, o dia e a ocorrência paga", async () => {
    const lar = await criarLar();
    const categoryId = categoriaDoLar(lar, "casa-contas");
    const tx = await saida(lar, {
      descricao: "[TEST] PAGTO SABESP",
      categoryId,
      spendType: "fixos",
      spendTypeSource: "categoria",
    });
    const resposta = await marcar(lar, tx);
    expect(resposta.status).toBe(200);
    const corpo = (await resposta.json()) as { fixedBill: { id: string; name: string }; alsoLinked: number };
    expect(corpo.fixedBill.name).toBe("[TEST] PAGTO SABESP");
    expect(corpo.alsoLinked).toBe(0);
    const [conta] = await contas(lar);
    expect(conta).toMatchObject({
      payment_method: "boleto",
      due_day: 20,
      amount_cents: 13100,
      source: "marcada",
      match_scope: "estabelecimento",
      remind_3_days: 1,
    });
    expect(await ligada(tx)).toBe(corpo.fixedBill.id);
    const paga = (await ocorrencias(corpo.fixedBill.id)).find((o) => o.cycle_key === "2026-10");
    expect(paga).toMatchObject({
      status: "paga",
      paid_transaction_id: tx,
      paid_on: "2026-10-20",
      due_on: "2026-10-20",
    });
    // O detalhe da compra traz a conta.
    const detalhe = (await (await callApi(appDoLar(lar), "GET", `/api/transactions/${tx}`)).json()) as {
      fixedBill: { id: string; name: string } | null;
    };
    expect(detalhe.fixedBill).toEqual({ id: corpo.fixedBill.id, name: "[TEST] PAGTO SABESP" });
  });

  it("recusa entrada, oculta e pagamento de fatura com 422 movimento_invalido; 404 para o que não existe", async () => {
    const lar = await criarLar();
    const entrada = await saida(lar, {
      descricao: "[TEST] ENTRADA",
      movement: "pix_recebido",
      amountCents: 5000,
    });
    const oculta = await saida(lar, { descricao: "[TEST] OCULTA" });
    await env.DB.prepare("UPDATE transactions SET hidden = 1 WHERE id = ?").bind(oculta).run();
    const fatura = await saida(lar, { descricao: "[TEST] FATURA", movement: "pagamento_fatura" });
    for (const id of [entrada, oculta, fatura]) {
      const resposta = await marcar(lar, id);
      expect(resposta.status).toBe(422);
      expect(await resposta.json()).toMatchObject({ error: "movimento_invalido" });
    }
    expect((await marcar(lar, "nao-existe")).status).toBe(404);
    expect((await marcar(lar, entrada, { fixedBillId: "x", extra: 1 })).status).toBe(400);
  });

  it("cenário 6: compra no cartão vira conta de cartão, sem vencimento nem aviso, e a próxima entra paga", async () => {
    const lar = await criarLar();
    const tx = await saida(lar, {
      descricao: "[TEST] ASAAS12MAT",
      na: "cartao",
      movement: "compra",
      amountCents: -9900,
    });
    const id = ((await (await marcar(lar, tx)).json()) as { fixedBill: { id: string } }).fixedBill.id;
    expect((await contas(lar))[0]).toMatchObject({
      payment_method: "cartao",
      due_day: null,
      remind_3_days: 0,
    });
    expect((await ocorrencias(id))[0]?.due_on).toBeNull();
    const proxima = await saida(lar, {
      descricao: "[TEST] ASAAS12MAT",
      na: "cartao",
      movement: "compra",
      amountCents: -9900,
      localDate: "2026-10-25",
    });
    await processNewTransactions(db(), lar.householdId, [proxima], AGORA);
    expect(await ligada(proxima)).toBe(id);
  });

  it("cenário 7: a previsão vem do ciclo anterior (um pagamento, dois pagamentos e sem pagamento)", async () => {
    const lar = await criarLar();
    // Um pagamento de 250,00 no ciclo anterior.
    const antigo = await saida(lar, {
      descricao: "[TEST] LUZ",
      amountCents: -25000,
      localDate: "2026-10-05",
    });
    const atual = await saida(lar, { descricao: "[TEST] LUZ", amountCents: -30000, localDate: "2026-11-05" });
    const id = ((await (await marcar(lar, atual)).json()) as { fixedBill: { id: string } }).fixedBill.id;
    expect(await ligada(antigo)).toBe(id);
    const porCiclo = Object.fromEntries((await ocorrencias(id)).map((o) => [o.cycle_key, o]));
    expect(porCiclo["2026-10"]?.expected_cents).toBe(25000);
    expect(porCiclo["2026-09"]?.expected_cents).toBe(30000);
    // O último valor pago é o da transação mais recente.
    expect((await contas(lar))[0]?.amount_cents).toBe(30000);

    // Dois pagamentos (100,00 e 150,00) no ciclo anterior somam 250,00.
    const a = await saida(lar, { descricao: "[TEST] AGUA", amountCents: -10000, localDate: "2026-10-03" });
    await saida(lar, { descricao: "[TEST] AGUA", amountCents: -15000, localDate: "2026-10-08" });
    const b = await saida(lar, { descricao: "[TEST] AGUA", amountCents: -17000, localDate: "2026-11-04" });
    const idAgua = ((await (await marcar(lar, b)).json()) as { fixedBill: { id: string } }).fixedBill.id;
    expect(await ligada(a)).toBe(idAgua);
    expect((await ocorrencias(idAgua)).find((o) => o.cycle_key === "2026-10")?.expected_cents).toBe(25000);

    // Sem pagamento no ciclo anterior: o último valor pago.
    const so = await saida(lar, { descricao: "[TEST] GAS", amountCents: -8800, localDate: "2026-10-22" });
    const idGas = ((await (await marcar(lar, so)).json()) as { fixedBill: { id: string } }).fixedBill.id;
    expect((await ocorrencias(idGas)).find((o) => o.cycle_key === "2026-10")?.expected_cents).toBe(8800);
  });

  it("cenário 8: marcar também liga os iguais do mês passado, e alsoLinked conta", async () => {
    const lar = await criarLar();
    const setembro = await saida(lar, { descricao: "[TEST] PAGTO ESCOLA", localDate: "2026-09-20" });
    const outubro = await saida(lar, { descricao: "[TEST] PAGTO ESCOLA", localDate: "2026-10-20" });
    const resposta = await marcar(lar, outubro);
    const corpo = (await resposta.json()) as { fixedBill: { id: string }; alsoLinked: number };
    expect(corpo.alsoLinked).toBe(1);
    expect(await ligada(setembro)).toBe(corpo.fixedBill.id);
    const porCiclo = Object.fromEntries((await ocorrencias(corpo.fixedBill.id)).map((o) => [o.cycle_key, o]));
    expect(porCiclo["2026-09"]).toMatchObject({ status: "paga", paid_transaction_id: setembro });
    expect(porCiclo["2026-10"]).toMatchObject({ status: "paga", paid_transaction_id: outubro });
  });

  it("cenário 9: liga a uma conta cadastrada à mão, que ganha a chave, sem criar conta nova", async () => {
    const lar = await criarLar();
    const energia = (
      (await (
        await callApi(appDoLar(lar), "POST", "/api/fixed-bills", {
          ...corpoDaConta,
          name: "Energia",
          paymentMethod: "debito",
        })
      ).json()) as { fixedBill: { id: string } }
    ).fixedBill.id;
    const tx = await saida(lar, { descricao: "[TEST] DEB ENERGIA", movement: "debito" });
    const resposta = await marcar(lar, tx, { fixedBillId: energia });
    expect(await resposta.json()).toMatchObject({ fixedBill: { id: energia, name: "Energia" } });
    const todas = await contas(lar);
    expect(todas).toHaveLength(1);
    expect(todas[0]).toMatchObject({ match_scope: "estabelecimento", match_value: "[TEST] DEB ENERGIA" });
    expect((await ocorrencias(energia)).find((o) => o.cycle_key === "2026-10")).toMatchObject({
      status: "paga",
      paid_transaction_id: tx,
    });
    expect((await marcar(lar, tx, { fixedBillId: "conta-de-outro" })).status).toBe(404);
  });

  it("cenário 10: textos diferentes ligam à mesma conta, e a chave continua a do primeiro", async () => {
    const lar = await criarLar();
    const primeiro = await saida(lar, { descricao: "[TEST] PAGTO CLARO", localDate: "2026-10-10" });
    const segundo = await saida(lar, { descricao: "[TEST] CLARO FIXO S/A", localDate: "2026-09-10" });
    const id = ((await (await marcar(lar, primeiro)).json()) as { fixedBill: { id: string } }).fixedBill.id;
    await marcar(lar, segundo, { fixedBillId: id });
    expect(await ligada(segundo)).toBe(id);
    const todas = await contas(lar);
    expect(todas).toHaveLength(1);
    expect(todas[0]?.match_value).toBe("[TEST] PAGTO CLARO");
  });

  it("marcar duas vezes a mesma transação não cria segunda conta", async () => {
    const lar = await criarLar();
    const tx = await saida(lar, { descricao: "[TEST] REPETIDA" });
    await marcar(lar, tx);
    await marcar(lar, tx);
    expect(await contas(lar)).toHaveLength(1);
  });

  it("Pix usa a chave do destinatário, e o próximo Pix para o mesmo destino entra sozinho", async () => {
    const lar = await criarLar();
    const pix = await saida(lar, {
      descricao: "[TEST] PIX A",
      movement: "pix_enviado",
      contraparte: "[TEST] JOAO SILVA",
      doc: "•••.456.789-••",
    });
    const id = ((await (await marcar(lar, pix)).json()) as { fixedBill: { id: string; name: string } })
      .fixedBill;
    expect(id.name).toBe("Pix para [TEST] JOAO SILVA");
    expect((await contas(lar))[0]).toMatchObject({ payment_method: "pix", match_scope: "destinatario" });
    const proximo = await saida(lar, {
      descricao: "[TEST] PIX B",
      movement: "pix_enviado",
      contraparte: "[test] joao silva",
      doc: "•••.456.789-••",
      localDate: "2026-10-28",
    });
    await processNewTransactions(db(), lar.householdId, [proximo], AGORA);
    expect(await ligada(proximo)).toBe(id.id);
  });

  it("transação sem ciclo liga, mas não ganha ocorrência paga", async () => {
    const lar = await criarLar();
    const tx = await inserirTransacao(lar, {
      movement: "boleto",
      amountCents: -4000,
      descricao: "[TEST] SEM CICLO",
    });
    const resposta = await marcar(lar, tx);
    const corpo = (await resposta.json()) as { fixedBill: { id: string } };
    expect(await ligada(tx)).toBe(corpo.fixedBill.id);
    expect(
      await contar("SELECT COUNT(*) AS total FROM fixed_bill_occurrences WHERE paid_transaction_id = ?", tx),
    ).toBe(0);
    expect((await ocorrencias(corpo.fixedBill.id)).every((o) => o.status === "pendente")).toBe(true);
  });

  it("cenário 13: só este pagamento desliga a transação, a ocorrência volta a pendente e a próxima continua reconhecida", async () => {
    const lar = await criarLar();
    const tx = await saida(lar, { descricao: "[TEST] PAGTO ACADEMIA" });
    const id = ((await (await marcar(lar, tx)).json()) as { fixedBill: { id: string } }).fixedBill.id;
    const resposta = await marcar(lar, tx, { fixedBillId: null, scope: "transacao" });
    expect(await resposta.json()).toEqual({ fixedBill: null, alsoLinked: 0 });
    expect(await ligada(tx)).toBeNull();
    expect((await ocorrencias(id)).find((o) => o.cycle_key === "2026-10")).toMatchObject({
      status: "pendente",
      paid_transaction_id: null,
      paid_on: null,
    });
    expect((await contas(lar))[0]?.archived_at).toBeNull();
    const proxima = await saida(lar, { descricao: "[TEST] PAGTO ACADEMIA", localDate: "2026-10-27" });
    await processNewTransactions(db(), lar.householdId, [proxima], AGORA);
    expect(await ligada(proxima)).toBe(id);
  });

  it("só este pagamento, com outro ligado no mesmo ciclo, deixa a ocorrência com o que sobrou", async () => {
    const lar = await criarLar();
    const a = await saida(lar, { descricao: "[TEST] DUAS", localDate: "2026-10-12", amountCents: -1000 });
    const b = await saida(lar, { descricao: "[TEST] DUAS", localDate: "2026-10-20", amountCents: -2000 });
    const id = ((await (await marcar(lar, a)).json()) as { fixedBill: { id: string } }).fixedBill.id;
    expect(await ligada(b)).toBe(id);
    await marcar(lar, b, { fixedBillId: null, scope: "transacao" });
    expect((await ocorrencias(id)).find((o) => o.cycle_key === "2026-10")).toMatchObject({
      status: "paga",
      paid_transaction_id: a,
    });
  });

  it("cenário 12: não é conta fixa tira as 3, apaga as ocorrências, arquiva e a próxima não é reconhecida", async () => {
    const lar = await criarLar();
    const ids = [
      await saida(lar, { descricao: "[TEST] PAGTO TRES", localDate: "2026-08-20" }),
      await saida(lar, { descricao: "[TEST] PAGTO TRES", localDate: "2026-09-20" }),
      await saida(lar, { descricao: "[TEST] PAGTO TRES", localDate: "2026-10-20" }),
    ];
    const id = ((await (await marcar(lar, ids[2] as string)).json()) as { fixedBill: { id: string } })
      .fixedBill.id;
    for (const tx of ids) expect(await ligada(tx)).toBe(id);
    await marcar(lar, ids[2] as string, { fixedBillId: null, scope: "conta" });
    for (const tx of ids) expect(await ligada(tx)).toBeNull();
    expect(await ocorrencias(id)).toEqual([]);
    expect((await contas(lar))[0]?.archived_at).not.toBeNull();
    const proxima = await saida(lar, { descricao: "[TEST] PAGTO TRES", localDate: "2026-10-28" });
    await processNewTransactions(db(), lar.householdId, [proxima], AGORA);
    expect(await ligada(proxima)).toBeNull();
    // Desligar o que já não tem conta é um sucesso sem efeito.
    expect(await (await marcar(lar, proxima, { fixedBillId: null })).json()).toEqual({
      fixedBill: null,
      alsoLinked: 0,
    });
  });
});

describe("reconhecer os próximos pagamentos (o gancho do pipeline)", () => {
  it("cenário 5: o próximo igual, com outro valor, liga, paga a ocorrência, herda categoria e tipo e fica fora da fila", async () => {
    const lar = await criarLar();
    const categoryId = categoriaDoLar(lar, "casa-contas");
    const primeiro = await saida(lar, {
      descricao: "[TEST] PAGTO SABESP",
      categoryId,
      spendType: "fixos",
      spendTypeSource: "categoria",
      categorizedBy: lar.memberId,
    });
    const id = ((await (await marcar(lar, primeiro)).json()) as { fixedBill: { id: string } }).fixedBill.id;
    // A categoria da conta vem da primeira transação.
    expect((await contas(lar))[0]).toBeDefined();
    await env.DB.prepare("UPDATE fixed_bills SET category_id = ?, spend_type = 'fixos' WHERE id = ?")
      .bind(categoryId, id)
      .run();

    const proxima = await saida(lar, {
      descricao: "[TEST] PAGTO SABESP",
      amountCents: -15000,
      localDate: "2026-11-02",
    });
    const resultado = await processNewTransactions(db(), lar.householdId, [proxima], AGORA);
    expect(resultado.pending).toEqual([proxima]);
    const linha = await lerTransacao(proxima);
    expect(linha).toMatchObject({ category_id: categoryId, spend_type: "fixos", spend_type_source: "regra" });
    expect(await ligada(proxima)).toBe(id);
    expect((await ocorrencias(id)).find((o) => o.cycle_key === "2026-10")).toMatchObject({
      status: "paga",
      paid_transaction_id: proxima,
    });
    expect((await contas(lar))[0]?.amount_cents).toBe(15000);
    expect(
      await contar("SELECT COUNT(*) AS total FROM categorization_queue WHERE transaction_id = ?", proxima),
    ).toBe(0);
  });

  it("reabre uma ocorrência dispensada e cria a do ciclo que ainda não existe", async () => {
    const lar = await criarLar();
    const primeiro = await saida(lar, { descricao: "[TEST] SEGURO", localDate: "2026-09-20" });
    const id = ((await (await marcar(lar, primeiro)).json()) as { fixedBill: { id: string } }).fixedBill.id;
    await env.DB.prepare(
      "UPDATE fixed_bill_occurrences SET status = 'dispensada', paid_transaction_id = NULL WHERE fixed_bill_id = ? AND cycle_key = '2026-10'",
    )
      .bind(id)
      .run();
    const outubro = await saida(lar, { descricao: "[TEST] SEGURO", localDate: "2026-10-20" });
    await processNewTransactions(db(), lar.householdId, [outubro], AGORA);
    expect((await ocorrencias(id)).find((o) => o.cycle_key === "2026-10")).toMatchObject({
      status: "paga",
      paid_transaction_id: outubro,
    });
    // O ciclo de novembro ainda não tinha ocorrência: a compra adiantada a cria já paga.
    const adiantada = await saida(lar, { descricao: "[TEST] SEGURO", localDate: "2026-11-15" });
    await processNewTransactions(db(), lar.householdId, [adiantada], AGORA);
    expect((await ocorrencias(id)).find((o) => o.cycle_key === "2026-11")).toMatchObject({
      status: "paga",
      paid_transaction_id: adiantada,
    });
  });

  it("cenário 11: a categoria e o tipo de uma pessoa não mudam, mas a transação liga", async () => {
    const lar = await criarLar();
    const categoriaDaConta = categoriaDoLar(lar, "casa-contas");
    const primeiro = await saida(lar, { descricao: "[TEST] PAGTO GAS" });
    const id = ((await (await marcar(lar, primeiro)).json()) as { fixedBill: { id: string } }).fixedBill.id;
    await env.DB.prepare("UPDATE fixed_bills SET category_id = ?, spend_type = 'fixos' WHERE id = ?")
      .bind(categoriaDaConta, id)
      .run();
    const escolhida = categoriaDoLar(lar, "mercado");
    const proxima = await saida(lar, {
      descricao: "[TEST] PAGTO GAS",
      localDate: "2026-11-01",
      categoryId: escolhida,
      categorizedBy: lar.memberId,
      spendType: "conforto",
      spendTypeSource: "escolhido",
    });
    await processNewTransactions(db(), lar.householdId, [proxima], AGORA);
    expect(await ligada(proxima)).toBe(id);
    expect(await lerTransacao(proxima)).toMatchObject({
      category_id: escolhida,
      spend_type: "conforto",
      spend_type_source: "escolhido",
    });
  });

  it("não liga entrada, oculta, removida nem pagamento de fatura, e ignora o lar sem conta", async () => {
    const lar = await criarLar();
    const primeiro = await saida(lar, { descricao: "[TEST] PAGTO LUZ2" });
    await marcar(lar, primeiro);
    const entrada = await saida(lar, {
      descricao: "[TEST] PAGTO LUZ2",
      movement: "pix_recebido",
      amountCents: 100,
    });
    const oculta = await saida(lar, { descricao: "[TEST] PAGTO LUZ2" });
    await env.DB.prepare("UPDATE transactions SET hidden = 1 WHERE id = ?").bind(oculta).run();
    const removida = await saida(lar, { descricao: "[TEST] PAGTO LUZ2", removedAt: AGORA });
    const fatura = await saida(lar, { descricao: "[TEST] PAGTO LUZ2", movement: "pagamento_fatura" });
    await processNewTransactions(db(), lar.householdId, [entrada, oculta, removida, fatura], AGORA);
    for (const id of [entrada, oculta, removida, fatura]) expect(await ligada(id)).toBeNull();

    const outro = await segundoLar();
    const semConta = await saida(outro, { descricao: "[TEST] PAGTO LUZ2" });
    await processNewTransactions(db(), outro.householdId, [semConta], AGORA);
    expect(await ligada(semConta)).toBeNull();
  });

  it("isola por lar: a chave de uma conta não liga transação de outro lar", async () => {
    const lar = await criarLar();
    const outro = await segundoLar();
    await marcar(lar, await saida(lar, { descricao: "[TEST] PAGTO IGUAL" }));
    const deOutro = await saida(outro, { descricao: "[TEST] PAGTO IGUAL", localDate: "2026-11-01" });
    await processNewTransactions(db(), outro.householdId, [deOutro], AGORA);
    expect(await ligada(deOutro)).toBeNull();
  });

  it("cada comando do gancho cabe em 100 parâmetros", async () => {
    const { espiaDeParametros } = await import("../helpers/parametros");
    const lar = await criarLar();
    await marcar(lar, await saida(lar, { descricao: "[TEST] PAGTO PARAMS" }));
    const ids: string[] = [];
    for (let i = 0; i < 5; i++)
      ids.push(await saida(lar, { descricao: "[TEST] PAGTO PARAMS", localDate: "2026-11-0" + (i + 1) }));
    const espia = espiaDeParametros(env.DB);
    await processNewTransactions(createDb(espia.env, newMeter()), lar.householdId, ids, AGORA);
    expect(espia.maiorComando()).toBeLessThanOrEqual(100);
  });
});

describe("ensureOccurrences", () => {
  it("cenário 15: roda duas vezes e há uma ocorrência por conta", async () => {
    const lar = await criarLar();
    const tx = await saida(lar, {
      descricao: "[TEST] PAGTO ENS",
      amountCents: -7000,
      localDate: "2026-10-05",
    });
    const id = ((await (await marcar(lar, tx)).json()) as { fixedBill: { id: string } }).fixedBill.id;
    await env.DB.prepare("DELETE FROM fixed_bill_occurrences").run();
    const ciclo = { key: "2026-10", startsOn: "2026-10-11", endsOn: "2026-11-10" };
    await ensureOccurrences(db(), lar.householdId, ciclo);
    await ensureOccurrences(db(), lar.householdId, ciclo);
    const todas = await ocorrencias(id);
    expect(todas).toHaveLength(1);
    // A previsão vem do ciclo anterior: o pagamento de 70,00 em 05/10 está no ciclo 2026-09.
    expect(todas[0]).toMatchObject({ status: "pendente", expected_cents: 7000, due_on: "2026-11-05" });
  });
});

describe("pagamentos do ciclo", () => {
  it("cenário 18: traz boleto, débito e Pix; deixa a compra e o oculto; mostra a conta fixa e abre o detalhe", async () => {
    const lar = await criarLar();
    const boleto = await saida(lar, { descricao: "[TEST] BOLETO", localDate: "2026-11-02" });
    const debito = await saida(lar, {
      descricao: "[TEST] DEBITO",
      movement: "debito",
      localDate: "2026-11-03",
    });
    const pix = await saida(lar, {
      descricao: "[TEST] PIX",
      movement: "pix_enviado",
      contraparte: "[TEST] MARIA",
      localDate: "2026-11-04",
    });
    await saida(lar, {
      descricao: "[TEST] COMPRA",
      na: "cartao",
      movement: "compra",
      localDate: "2026-11-05",
    });
    const oculto = await saida(lar, { descricao: "[TEST] OCULTO", localDate: "2026-11-06" });
    await env.DB.prepare("UPDATE transactions SET hidden = 1 WHERE id = ?").bind(oculto).run();
    await saida(lar, { descricao: "[TEST] ANTERIOR", localDate: "2026-10-02" });
    await marcar(lar, boleto);

    const lista = (await (await callApi(appDoLar(lar), "GET", "/api/cycle/payments")).json()) as {
      items: {
        transactionId: string;
        title: string;
        fixedBill: { name: string } | null;
        detailPath: string;
        movement: string;
      }[];
      nextCursor: string | null;
    };
    expect(lista.items.map((i) => i.transactionId)).toEqual([pix, debito, boleto]);
    expect(lista.items[0]).toMatchObject({ title: "Pix para [TEST] MARIA", detailPath: `/pix/${pix}` });
    expect(lista.items[1]?.detailPath).toBe(`/compras/${debito}`);
    expect(lista.items[2]?.fixedBill).toMatchObject({ name: "[TEST] BOLETO" });
    expect(lista.nextCursor).toBeNull();

    const anterior = (await (
      await callApi(appDoLar(lar), "GET", "/api/cycle/payments?ciclo=anterior")
    ).json()) as {
      items: { title: string }[];
    };
    expect(anterior.items.map((i) => i.title)).toEqual(["[TEST] ANTERIOR"]);
  });

  it("pagamento de cartão negativo entra com o selo e abre pelo movimento original; sem ciclo anterior, vazio", async () => {
    const lar = await criarLar();
    const pix = await saida(lar, {
      descricao: "[TEST] PIX FATURA",
      movement: "pagamento_fatura",
      movementOriginal: "pix_enviado",
      contraparte: "[TEST] BANCO",
      localDate: "2026-11-04",
    });
    const lista = (await (await callApi(appDoLar(lar), "GET", "/api/cycle/payments")).json()) as {
      items: { isCardPayment: boolean; detailPath: string }[];
    };
    expect(lista.items).toEqual([
      expect.objectContaining({ isCardPayment: true, detailPath: `/pix/${pix}` }),
    ]);
    // Lar sem nenhum ciclo anterior no calendário.
    const novo = await segundoLar();
    await ensureCalendar(db(), novo.householdId, "2026-10-20", "2026-11-05");
    await env.DB.prepare("DELETE FROM cycles WHERE household_id = ? AND key < '2026-10'")
      .bind(novo.householdId)
      .run();
    const vazio = await callApi(appDoLar(novo), "GET", "/api/cycle/payments?ciclo=anterior");
    expect(await vazio.json()).toEqual({ items: [], nextCursor: null });
  });

  it("pagina de 50 em 50 com cursor opaco, isola por lar e recusa parâmetros inválidos", async () => {
    const lar = await criarLar();
    const outro = await segundoLar();
    await ensureCalendar(db(), lar.householdId, "2026-09-01", "2026-11-30");
    await env.DB.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 55)
       INSERT INTO transactions (id, household_id, external_id, bank_item_id, account_id, movement, occurred_at, local_date,
         amount_cents, original_description, establishment_key, cycle_key, last_seen_at)
       SELECT 'pg-' || i, ?, 'ext-pg-' || i, ?, ?, 'boleto', '2026-11-01T12:00:00.000Z', '2026-11-01', -1000,
         '[TEST] PAGAMENTO ' || i, 'K' || i, '2026-10', ? FROM n`,
    )
      .bind(lar.householdId, lar.bankItemId, lar.accountId, AGORA)
      .run();
    const primeira = (await (await callApi(appDoLar(lar), "GET", "/api/cycle/payments")).json()) as {
      items: { transactionId: string }[];
      nextCursor: string;
    };
    expect(primeira.items).toHaveLength(50);
    expect(primeira.nextCursor).toEqual(expect.any(String));
    const segunda = (await (
      await callApi(
        appDoLar(lar),
        "GET",
        `/api/cycle/payments?cursor=${encodeURIComponent(primeira.nextCursor)}`,
      )
    ).json()) as { items: { transactionId: string }[]; nextCursor: string | null };
    expect(segunda.items).toHaveLength(5);
    expect(segunda.nextCursor).toBeNull();
    expect(new Set([...primeira.items, ...segunda.items].map((i) => i.transactionId)).size).toBe(55);
    expect(
      ((await (await callApi(appDoLar(outro), "GET", "/api/cycle/payments")).json()) as { items: [] }).items,
    ).toEqual([]);
    expect((await callApi(appDoLar(lar), "GET", "/api/cycle/payments?ciclo=proximo")).status).toBe(422);
    expect((await callApi(appDoLar(lar), "GET", "/api/cycle/payments?cursor=%%%")).status).toBe(422);
  });
});

describe("regra automática apagada (vindo da TASK-0802)", () => {
  it("não muda o tipo das transações ligadas a uma conta fixa, e muda as outras", async () => {
    const lar = await criarLar();
    const app = appDoLar(lar);
    const comConta = await saida(lar, {
      descricao: "[TEST] PIX CORRETORA",
      movement: "pix_enviado",
      contraparte: "CORRETORA X LTDA",
      doc: "•••.456.789-••",
    });
    const semConta = await saida(lar, {
      descricao: "[TEST] PIX CORRETORA 2",
      movement: "pix_enviado",
      contraparte: "CORRETORA X SA",
      doc: "•••.000.000-••",
    });
    await marcar(lar, comConta);
    const criada = (await (
      await callApi(app, "POST", "/api/automatic-rules", { kind: "corretora", matchValue: "corretora x" })
    ).json()) as { rule: { id: string } };
    expect(await lerTransacao(comConta)).toMatchObject({
      spend_type: "investimentos",
      spend_type_source: "regra",
    });
    expect(await lerTransacao(semConta)).toMatchObject({
      spend_type: "investimentos",
      spend_type_source: "regra",
    });
    const apagada = await callApi(app, "DELETE", `/api/automatic-rules/${criada.rule.id}`);
    expect(apagada.status).toBe(200);
    expect(await lerTransacao(comConta)).toMatchObject({
      spend_type: "investimentos",
      spend_type_source: "regra",
    });
    expect((await lerTransacao(semConta)).spend_type_source).not.toBe("regra");
  });
});

describe("trocar de conta e outras guardas (revisão independente)", () => {
  it("trocar para uma conta à mão: a conta criada pela chave sai, as transações passam para a escolhida e ela ganha a chave", async () => {
    const lar = await criarLar();
    const energia = (
      (await (
        await callApi(appDoLar(lar), "POST", "/api/fixed-bills", {
          ...corpoDaConta,
          name: "Energia",
          paymentMethod: "debito",
        })
      ).json()) as { fixedBill: { id: string } }
    ).fixedBill.id;
    const antigo = await saida(lar, {
      descricao: "[TEST] DEB LUZ",
      movement: "debito",
      localDate: "2026-09-20",
    });
    const tx = await saida(lar, { descricao: "[TEST] DEB LUZ", movement: "debito" });
    const criadaPorEngano = ((await (await marcar(lar, tx)).json()) as { fixedBill: { id: string } })
      .fixedBill.id;
    expect(criadaPorEngano).not.toBe(energia);
    await marcar(lar, tx, { fixedBillId: energia });
    expect(await ligada(tx)).toBe(energia);
    expect(await ligada(antigo)).toBe(energia);
    const todas = await contas(lar);
    expect(todas.find((c) => c.id === criadaPorEngano)?.archived_at).not.toBeNull();
    expect(todas.find((c) => c.id === energia)).toMatchObject({
      match_value: "[TEST] DEB LUZ",
      archived_at: null,
    });
    expect(await ocorrencias(criadaPorEngano)).toEqual([]);
    expect((await ocorrencias(energia)).find((o) => o.cycle_key === "2026-10")).toMatchObject({
      status: "paga",
      paid_transaction_id: tx,
    });
    // O próximo pagamento igual entra na Energia.
    const proximo = await saida(lar, {
      descricao: "[TEST] DEB LUZ",
      movement: "debito",
      localDate: "2026-10-28",
    });
    await processNewTransactions(db(), lar.householdId, [proximo], AGORA);
    expect(await ligada(proximo)).toBe(energia);
  });

  it("trocar de uma conta à mão para outra só tira este pagamento da primeira", async () => {
    const lar = await criarLar();
    const [a, b] = await Promise.all(
      ["Conta A", "Conta B"].map(
        async (name) =>
          (
            (await (
              await callApi(appDoLar(lar), "POST", "/api/fixed-bills", { ...corpoDaConta, name })
            ).json()) as {
              fixedBill: { id: string };
            }
          ).fixedBill.id,
      ),
    );
    const tx = await saida(lar, { descricao: "[TEST] PAGTO TROCA" });
    await marcar(lar, tx, { fixedBillId: a });
    await marcar(lar, tx, { fixedBillId: b });
    expect(await ligada(tx)).toBe(b);
    expect((await ocorrencias(a as string)).find((o) => o.cycle_key === "2026-10")?.status).toBe("pendente");
    expect((await contas(lar)).filter((c) => c.archived_at === null)).toHaveLength(2);
  });

  it("recusa ligar compra de cartão a conta de outra forma de pagamento, e o contrário", async () => {
    const lar = await criarLar();
    const boleto = (
      (await (await callApi(appDoLar(lar), "POST", "/api/fixed-bills", corpoDaConta)).json()) as {
        fixedBill: { id: string };
      }
    ).fixedBill.id;
    const compra = await saida(lar, { descricao: "[TEST] CARTAO X", na: "cartao", movement: "compra" });
    const resposta = await marcar(lar, compra, { fixedBillId: boleto });
    expect(resposta.status).toBe(422);
    expect(await resposta.json()).toMatchObject({ error: "movimento_invalido" });
    expect(await ligada(compra)).toBeNull();
  });

  it("o tipo da conta não faz compra de cartão virar Metas nem Investimentos", async () => {
    const lar = await criarLar();
    const primeira = await saida(lar, { descricao: "[TEST] LOJA GUARDA", na: "cartao", movement: "compra" });
    const id = ((await (await marcar(lar, primeira)).json()) as { fixedBill: { id: string } }).fixedBill.id;
    await env.DB.prepare("UPDATE fixed_bills SET spend_type = 'metas' WHERE id = ?").bind(id).run();
    const proxima = await saida(lar, {
      descricao: "[TEST] LOJA GUARDA",
      na: "cartao",
      movement: "compra",
      localDate: "2026-10-28",
    });
    await processNewTransactions(db(), lar.householdId, [proxima], AGORA);
    expect(await ligada(proxima)).toBe(id);
    expect((await lerTransacao(proxima)).spend_type).not.toBe("metas");
  });

  it("um pagamento antigo importado depois não volta o valor da conta nem a ocorrência paga", async () => {
    const lar = await criarLar();
    const recente = await saida(lar, {
      descricao: "[TEST] ANTIGO",
      amountCents: -20000,
      localDate: "2026-10-25",
    });
    const id = ((await (await marcar(lar, recente)).json()) as { fixedBill: { id: string } }).fixedBill.id;
    const velho = await saida(lar, {
      descricao: "[TEST] ANTIGO",
      amountCents: -9000,
      localDate: "2026-10-12",
    });
    await processNewTransactions(db(), lar.householdId, [velho], AGORA);
    expect(await ligada(velho)).toBe(id);
    expect((await contas(lar))[0]?.amount_cents).toBe(20000);
    expect((await ocorrencias(id)).find((o) => o.cycle_key === "2026-10")).toMatchObject({
      paid_transaction_id: recente,
      paid_on: "2026-10-25",
    });
  });
});

// Rodada 2 (avaliação da Fable): a troca de conta, a guarda do matcher, a forma de pagamento nos três caminhos, o
// pagamento de cartão que tira a conta, e os testes que seguram o isolamento, a previsão e as três funções de ocorrência.

// Um Db cujo $client roda um gancho logo depois da leitura do matcher (a janela entre a leitura e a escrita).
function dbComGancho(depoisDaLeitura: () => Promise<void>): Db {
  const real = env.DB;
  const falso = {
    prepare: (sql: string) => {
      const comando = real.prepare(sql);
      if (!sql.includes("UNION ALL") || !sql.includes("json_each")) return comando;
      return {
        bind: (...argumentos: unknown[]) => {
          const ligado = comando.bind(...argumentos);
          return {
            all: async () => {
              const resultado = await ligado.all();
              await depoisDaLeitura();
              return resultado;
            },
          };
        },
      } as unknown as D1PreparedStatement;
    },
    batch: (comandos: D1PreparedStatement[]) => real.batch(comandos),
  };
  return { $client: falso } as unknown as Db;
}

const idDaMarca = async (
  lar: Pick<Lar, "householdId" | "memberId">,
  tx: string,
  corpo: unknown = { fixedBillId: "nova" },
) => ((await (await marcar(lar, tx, corpo)).json()) as { fixedBill: { id: string } }).fixedBill.id;

describe("rodada 2: trocar de conta só funde com a mesma chave", () => {
  it("achado 1: trocar o segundo boleto da conta para 'Nova conta fixa' não engole a conta de outro texto", async () => {
    const lar = await criarLar();
    const setembro = await saida(lar, { descricao: "[TEST] PAGTO CLARO", localDate: "2026-09-20" });
    const outubro = await saida(lar, { descricao: "[TEST] PAGTO CLARO", localDate: "2026-10-20" });
    const segundo = await saida(lar, { descricao: "[TEST] CLARO FIXO S/A", localDate: "2026-10-25" });
    const b1 = await idDaMarca(lar, outubro);
    await marcar(lar, segundo, { fixedBillId: b1 });
    expect(await ligada(segundo)).toBe(b1);
    // Pela tela: "Trocar" -> "Nova conta fixa".
    const b2 = await idDaMarca(lar, segundo);
    expect(b2).not.toBe(b1);
    const todas = await contas(lar);
    expect(todas.find((c) => c.id === b1)).toMatchObject({
      archived_at: null,
      match_value: "[TEST] PAGTO CLARO",
    });
    expect(await ligada(setembro)).toBe(b1);
    expect(await ligada(outubro)).toBe(b1);
    expect(await ligada(segundo)).toBe(b2);
    const porCiclo = Object.fromEntries((await ocorrencias(b1)).map((o) => [o.cycle_key, o]));
    expect(porCiclo["2026-09"]).toMatchObject({ status: "paga", paid_transaction_id: setembro });
    expect(porCiclo["2026-10"]).toMatchObject({ status: "paga", paid_transaction_id: outubro });
    // O próximo "PAGTO CLARO" continua reconhecido.
    const proximo = await saida(lar, { descricao: "[TEST] PAGTO CLARO", localDate: "2026-10-28" });
    await processNewTransactions(db(), lar.householdId, [proximo], AGORA);
    expect(await ligada(proximo)).toBe(b1);
  });
});

describe("rodada 2: a escrita do matcher confere de novo", () => {
  it("achado 2a: 'Deixar de ser' entre a leitura e a escrita não deixa a transação numa conta arquivada", async () => {
    const lar = await criarLar();
    const categoryId = categoriaDoLar(lar, "casa-contas");
    const primeira = await saida(lar, {
      descricao: "[TEST] PAGTO GANCHO",
      categoryId,
      spendType: "fixos",
      spendTypeSource: "categoria",
    });
    const id = await idDaMarca(lar, primeira);
    const nova = await saida(lar, {
      descricao: "[TEST] PAGTO GANCHO",
      amountCents: -99999,
      localDate: "2026-10-28",
    });
    await env.DB.prepare(
      "INSERT INTO categorization_queue (transaction_id, enqueued_at, attempts) VALUES (?, ?, 0)",
    )
      .bind(nova, AGORA)
      .run();
    const antes = (await contas(lar))[0]?.amount_cents;
    await linkKnownPayments(
      dbComGancho(async () => {
        await env.DB.prepare("UPDATE fixed_bills SET archived_at = ? WHERE id = ?").bind(AGORA, id).run();
      }),
      lar.householdId,
      [nova],
      AGORA,
    );
    expect(await ligada(nova)).toBeNull();
    expect(
      await contar(
        "SELECT COUNT(*) AS total FROM fixed_bill_occurrences WHERE paid_transaction_id = ?",
        nova,
      ),
    ).toBe(0);
    // Sem a conta, nem o tipo da conta (origem regra) nem a saída da fila de sugestões valem para a transação.
    expect(await lerTransacao(nova)).toMatchObject({
      category_id: null,
      spend_type: null,
      spend_type_source: null,
    });
    expect(
      await contar("SELECT COUNT(*) AS total FROM categorization_queue WHERE transaction_id = ?", nova),
    ).toBe(1);
    expect((await contas(lar))[0]?.amount_cents).toBe(antes);
  });

  it("achado 2b: se a pessoa liga a transação a outra conta nesse intervalo, o matcher não sobrescreve", async () => {
    const lar = await criarLar();
    const categoryId = categoriaDoLar(lar, "casa-contas");
    const primeira = await saida(lar, {
      descricao: "[TEST] PAGTO GANCHO2",
      categoryId,
      spendType: "fixos",
      spendTypeSource: "categoria",
    });
    const id = await idDaMarca(lar, primeira);
    const outra = (
      (await (
        await callApi(appDoLar(lar), "POST", "/api/fixed-bills", { ...corpoDaConta, name: "Outra" })
      ).json()) as {
        fixedBill: { id: string };
      }
    ).fixedBill.id;
    const nova = await saida(lar, {
      descricao: "[TEST] PAGTO GANCHO2",
      amountCents: -88888,
      localDate: "2026-10-28",
    });
    await env.DB.prepare(
      "INSERT INTO categorization_queue (transaction_id, enqueued_at, attempts) VALUES (?, ?, 0)",
    )
      .bind(nova, AGORA)
      .run();
    const antes = (await contas(lar)).find((c) => c.id === id)?.amount_cents;
    await linkKnownPayments(
      dbComGancho(async () => {
        await env.DB.prepare("UPDATE transactions SET fixed_bill_id = ? WHERE id = ?")
          .bind(outra, nova)
          .run();
      }),
      lar.householdId,
      [nova],
      AGORA,
    );
    expect(await ligada(nova)).toBe(outra);
    expect(
      await contar(
        "SELECT COUNT(*) AS total FROM fixed_bill_occurrences WHERE paid_transaction_id = ?",
        nova,
      ),
    ).toBe(0);
    expect((await ocorrencias(id)).every((o) => o.paid_transaction_id !== nova)).toBe(true);
    // Sem a conta, nem o tipo da conta (origem regra) nem a saída da fila de sugestões valem para a transação.
    expect(await lerTransacao(nova)).toMatchObject({
      category_id: null,
      spend_type: null,
      spend_type_source: null,
    });
    expect(
      await contar("SELECT COUNT(*) AS total FROM categorization_queue WHERE transaction_id = ?", nova),
    ).toBe(1);
    expect((await contas(lar)).find((c) => c.id === id)?.amount_cents).toBe(antes);
  });
});

describe("rodada 2: testes que seguram o que dizem", () => {
  it("achado 3a: a lista dos pagamentos não traz o pagamento de outro lar que tem calendário e o mesmo ciclo", async () => {
    const lar = await criarLar();
    const outro = await segundoLar();
    const meu = await saida(lar, { descricao: "[TEST] MEU BOLETO", localDate: "2026-11-02" });
    const dele = await saida(outro, { descricao: "[TEST] BOLETO DO OUTRO", localDate: "2026-11-03" });
    const minha = (await (await callApi(appDoLar(lar), "GET", "/api/cycle/payments")).json()) as {
      items: { transactionId: string }[];
    };
    expect(minha.items.map((i) => i.transactionId)).toEqual([meu]);
    const dele2 = (await (await callApi(appDoLar(outro), "GET", "/api/cycle/payments")).json()) as {
      items: { transactionId: string }[];
    };
    expect(dele2.items.map((i) => i.transactionId)).toEqual([dele]);
  });

  it("achado 3b: o matcher não liga a transação a uma conta de outro lar com a mesma chave", async () => {
    const lar = await criarLar();
    const outro = await segundoLar();
    await marcar(lar, await saida(lar, { descricao: "[TEST] PAGTO PROPRIO" }));
    const deOutro = await saida(outro, { descricao: "[TEST] PAGTO COMUM" });
    const contaDoOutro = await idDaMarca(outro, deOutro);
    const minha = await saida(lar, { descricao: "[TEST] PAGTO COMUM", localDate: "2026-10-28" });
    await processNewTransactions(db(), lar.householdId, [minha], AGORA);
    expect(await ligada(minha)).toBeNull();
    expect(await ligada(deOutro)).toBe(contaDoOutro);
  });

  it("achado 3c: marcar não liga os iguais de outro lar que tem a mesma chave", async () => {
    const lar = await criarLar();
    const outro = await segundoLar();
    const meu = await saida(lar, { descricao: "[TEST] PAGTO IGUAL2" });
    const dele = await saida(outro, { descricao: "[TEST] PAGTO IGUAL2", localDate: "2026-10-05" });
    const resposta = (await (await marcar(lar, meu)).json()) as { alsoLinked: number };
    expect(resposta.alsoLinked).toBe(0);
    expect(await ligada(dele)).toBeNull();
  });

  it("achado 3d: ensureOccurrences cria já paga a ocorrência de um ciclo que tem pagamento ligado", async () => {
    const lar = await criarLar();
    const tx = await saida(lar, { descricao: "[TEST] PAGTO NASCE", localDate: "2026-10-20" });
    const id = await idDaMarca(lar, tx);
    await env.DB.prepare("DELETE FROM fixed_bill_occurrences WHERE fixed_bill_id = ?").bind(id).run();
    await ensureOccurrences(db(), lar.householdId, {
      key: "2026-10",
      startsOn: "2026-10-11",
      endsOn: "2026-11-10",
    });
    expect(await ocorrencias(id)).toMatchObject([
      { cycle_key: "2026-10", status: "paga", paid_transaction_id: tx, paid_on: "2026-10-20" },
    ]);
  });

  it("achado 3e: a conta marcada leva a categoria e o tipo da transação", async () => {
    const lar = await criarLar();
    const categoryId = categoriaDoLar(lar, "casa-contas");
    const tx = await saida(lar, {
      descricao: "[TEST] PAGTO CATEGORIA",
      categoryId,
      spendType: "conforto",
      spendTypeSource: "escolhido",
    });
    await marcar(lar, tx);
    const [linha] = (
      await env.DB.prepare("SELECT category_id, spend_type FROM fixed_bills WHERE household_id = ?")
        .bind(lar.householdId)
        .all()
    ).results as { category_id: string | null; spend_type: string | null }[];
    expect(linha).toEqual({ category_id: categoryId, spend_type: "conforto" });
  });

  it("achado 3f: ao marcar, a previsão da pendente do ciclo atual é refeita com o que foi pago no ciclo anterior", async () => {
    const lar = await criarLar();
    const energia = (
      (await (
        await callApi(appDoLar(lar), "POST", "/api/fixed-bills", {
          ...corpoDaConta,
          name: "Energia",
          paymentMethod: "debito",
          amountCents: 10000,
        })
      ).json()) as { fixedBill: { id: string } }
    ).fixedBill.id;
    expect((await ocorrencias(energia))[0]).toMatchObject({ status: "pendente", expected_cents: 10000 });
    const anterior = await saida(lar, {
      descricao: "[TEST] DEB PREVISAO",
      movement: "debito",
      amountCents: -25000,
      localDate: "2026-09-20",
    });
    await marcar(lar, anterior, { fixedBillId: energia });
    expect((await ocorrencias(energia)).find((o) => o.cycle_key === "2026-10")).toMatchObject({
      status: "pendente",
      expected_cents: 25000,
    });
  });

  it("achado 3g/4: setOccurrencePaid, Pending e Skipped mudam a ocorrência do lar, e só dela", async () => {
    const lar = await criarLar();
    const outro = await segundoLar();
    const id = (
      (await (await callApi(appDoLar(lar), "POST", "/api/fixed-bills", corpoDaConta)).json()) as {
        fixedBill: { id: string };
      }
    ).fixedBill.id;
    const ocorrencia = (
      await env.DB.prepare("SELECT id FROM fixed_bill_occurrences WHERE fixed_bill_id = ?")
        .bind(id)
        .first<{ id: string }>()
    )?.id as string;
    const le = async () =>
      env.DB.prepare("SELECT status, paid_on, paid_transaction_id FROM fixed_bill_occurrences WHERE id = ?")
        .bind(ocorrencia)
        .first();

    await setOccurrencePaid(db(), lar.householdId, ocorrencia, "2026-10-18");
    expect(await le()).toEqual({ status: "paga", paid_on: "2026-10-18", paid_transaction_id: null });
    await setOccurrenceSkipped(db(), lar.householdId, ocorrencia);
    expect(await le()).toEqual({ status: "dispensada", paid_on: null, paid_transaction_id: null });
    await setOccurrencePending(db(), lar.householdId, ocorrencia);
    expect(await le()).toEqual({ status: "pendente", paid_on: null, paid_transaction_id: null });

    // Outro lar não mexe na ocorrência.
    await setOccurrencePaid(db(), outro.householdId, ocorrencia, "2026-10-19");
    await setOccurrenceSkipped(db(), outro.householdId, ocorrencia);
    expect(await le()).toEqual({ status: "pendente", paid_on: null, paid_transaction_id: null });
    await setOccurrencePaid(db(), lar.householdId, ocorrencia, "2026-10-18");
    await setOccurrencePending(db(), outro.householdId, ocorrencia);
    expect(await le()).toMatchObject({ status: "paga" });
  });
});

describe("rodada 2: pagamento de cartão tira a transação da conta fixa", () => {
  it("achado 5: virar 'É pagamento de cartão' devolve a ocorrência a pendente e tira a transação da conta", async () => {
    const lar = await criarLar();
    const tx = await saida(lar, { descricao: "[TEST] PAGTO VIRA FATURA" });
    const id = (
      (await (await callApi(appDoLar(lar), "POST", "/api/fixed-bills", corpoDaConta)).json()) as {
        fixedBill: { id: string };
      }
    ).fixedBill.id;
    await marcar(lar, tx, { fixedBillId: id });
    expect((await ocorrencias(id)).find((o) => o.cycle_key === "2026-10")?.status).toBe("paga");
    const resposta = await callApi(appDoLar(lar), "PUT", `/api/transactions/${tx}/card-payment`, {
      isCardPayment: true,
    });
    expect(resposta.status).toBe(200);
    expect(await ligada(tx)).toBeNull();
    expect((await ocorrencias(id)).find((o) => o.cycle_key === "2026-10")).toMatchObject({
      status: "pendente",
      paid_transaction_id: null,
      paid_on: null,
    });
  });
});

describe("TASK-0405: pagamento de cartão e a origem da conta fixa", () => {
  const virarPagamento = (lar: Lar, tx: string) =>
    callApi(appDoLar(lar), "PUT", `/api/transactions/${tx}/card-payment`, { isCardPayment: true });

  it("conta que nasceu de marcar: deixa de ser conta fixa, e o pagamento e os iguais saem dela", async () => {
    const lar = await criarLar();
    const antigo = await saida(lar, { descricao: "[TEST] PAGTO NU", localDate: "2026-09-20" });
    const tx = await saida(lar, { descricao: "[TEST] PAGTO NU" });
    const id = await idDaMarca(lar, tx);
    expect(await ligada(antigo)).toBe(id);
    const resposta = await virarPagamento(lar, tx);
    expect(await resposta.json()).toEqual({ isCardPayment: true, alsoMarked: 1 });
    expect(await ligada(tx)).toBeNull();
    expect(await ligada(antigo)).toBeNull();
    expect((await lerTransacao(antigo)).movement).toBe("pagamento_fatura");
    expect((await contas(lar)).find((c) => c.id === id)?.archived_at).not.toBeNull();
    expect(await ocorrencias(id)).toEqual([]);
  });

  it("conta cadastrada à mão: continua ativa, sem os pagamentos que viraram de cartão, e a ocorrência volta a pendente", async () => {
    const lar = await criarLar();
    const id = (
      (await (
        await callApi(appDoLar(lar), "POST", "/api/fixed-bills", { ...corpoDaConta, name: "Fatura Nu" })
      ).json()) as { fixedBill: { id: string } }
    ).fixedBill.id;
    const antigo = await saida(lar, { descricao: "[TEST] PAGTO NU2", localDate: "2026-09-20" });
    const tx = await saida(lar, { descricao: "[TEST] PAGTO NU2" });
    await marcar(lar, tx, { fixedBillId: id });
    expect(await ligada(antigo)).toBe(id);
    const resposta = await virarPagamento(lar, tx);
    expect(await resposta.json()).toEqual({ isCardPayment: true, alsoMarked: 1 });
    expect(await ligada(tx)).toBeNull();
    expect(await ligada(antigo)).toBeNull();
    expect((await lerTransacao(antigo)).movement).toBe("pagamento_fatura");
    expect((await contas(lar)).find((c) => c.id === id)?.archived_at).toBeNull();
    const porCiclo = Object.fromEntries((await ocorrencias(id)).map((o) => [o.cycle_key, o]));
    expect(porCiclo["2026-10"]).toMatchObject({ status: "pendente", paid_transaction_id: null });
    expect(porCiclo["2026-09"]).toMatchObject({ status: "pendente", paid_transaction_id: null });
  });
});

describe("rodada 2: a mesma regra de forma de pagamento nos três caminhos", () => {
  it("achado 6: conta de cartão não liga débito de conta, nem pelos iguais nem pelo matcher; o PUT segue com o 422", async () => {
    const lar = await criarLar();
    const debitoAntigo = await saida(lar, {
      descricao: "[TEST] ACADEMIA X",
      movement: "debito",
      localDate: "2026-09-20",
    });
    const compra = await saida(lar, {
      descricao: "[TEST] ACADEMIA X",
      na: "cartao",
      movement: "compra",
      amountCents: -9900,
      localDate: "2026-10-05",
    });
    const id = await idDaMarca(lar, compra);
    // Os iguais: o débito antigo (mesma chave) não entra na conta de cartão.
    expect(await ligada(debitoAntigo)).toBeNull();
    // O matcher: o débito novo também não.
    const debitoNovo = await saida(lar, {
      descricao: "[TEST] ACADEMIA X",
      movement: "debito",
      localDate: "2026-10-28",
    });
    await processNewTransactions(db(), lar.householdId, [debitoNovo], AGORA);
    expect(await ligada(debitoNovo)).toBeNull();
    // A compra de cartão seguinte entra.
    const compraNova = await saida(lar, {
      descricao: "[TEST] ACADEMIA X",
      na: "cartao",
      movement: "compra",
      amountCents: -9900,
      localDate: "2026-10-29",
    });
    await processNewTransactions(db(), lar.householdId, [compraNova], AGORA);
    expect(await ligada(compraNova)).toBe(id);
    // O PUT com o id: 422.
    const resposta = await marcar(lar, debitoNovo, { fixedBillId: id });
    expect(resposta.status).toBe(422);
    // E o contrário: conta de débito não leva a compra de cartão dos iguais.
    const debito = await saida(lar, {
      descricao: "[TEST] SEGURO Y",
      movement: "debito",
      localDate: "2026-10-06",
    });
    const compraIgual = await saida(lar, {
      descricao: "[TEST] SEGURO Y",
      na: "cartao",
      movement: "compra",
      localDate: "2026-09-06",
    });
    await marcar(lar, debito);
    expect(await ligada(compraIgual)).toBeNull();
  });
});
