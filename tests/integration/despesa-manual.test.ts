import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/worker/app";
import { afterIngest } from "../../src/worker/bank/after-ingest";
import { reconcileHousehold } from "../../src/worker/bank/classify";
import { computeLimitBase } from "../../src/worker/income/limit-base";
import { SQL_AGENDAR } from "../../src/worker/sync/daily";
import { aquecerOPortao, semearPronto } from "./helpers/app";
import { appDoLar, chamar, dbDeTeste, prepararCiclos } from "./helpers/pix-recebido";
import {
  AGORA,
  categoriaDoLar,
  criarLar,
  criarOutroLar,
  HOJE,
  inserirTransacao,
  type Lar,
} from "./helpers/regras";

// Despesa lançada à mão (TASK-0223). Dados [TEST]. O ciclo 2026-10 (11/10 a 10/11) é o de AGORA.

beforeEach(async () => {
  await semearPronto(env.DB);
  await aquecerOPortao(createApp({}));
});

// US$ 2.000,00 a 5,50 = R$ 11.000,00; vieram R$ 4.000,00.
async function criarSalarioEmDolar(lar: Lar, ciclo = "2026-10"): Promise<string> {
  const id = crypto.randomUUID();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO fixed_incomes (id, household_id, name, currency, amount_cents, usual_day, arrival, kept_usd_is_investment)
       VALUES (?, ?, '[TEST] Salário em dólar', 'USD', 200000, 5, 'partes', 1)`,
    ).bind(id, lar.householdId),
    env.DB.prepare(
      `INSERT INTO fixed_income_receipts (id, fixed_income_id, cycle_key, amount_cents, received_on, confirmed_by, fx_rate, fx_date)
       VALUES (?, ?, ?, 400000, ?, ?, 55000, ?)`,
    ).bind(crypto.randomUUID(), id, ciclo, `${ciclo}-12`, lar.memberId, `${ciclo}-12`),
  ]);
  return id;
}

const imposto = (lar: Lar, extras: Record<string, unknown> = {}) => ({
  description: "[TEST] Imposto da empresa",
  amountCents: 300_000,
  date: "2026-10-20",
  categoryId: categoriaDoLar(lar, "impostos"),
  fixedIncomeId: null,
  ...extras,
});

describe("imposto pago direto do salário em dólar", () => {
  it("sai do que ficou em dólar, aparece nos gastos do mês e do ano, e fica fora do limite", async () => {
    const lar = await criarLar();
    await prepararCiclos(lar);
    const renda = await criarSalarioEmDolar(lar);
    const app = appDoLar(lar);
    const gastoNoLimite = async () => (await chamar(app, "GET", "/api/cycle/summary")).corpo.spentCents;
    const antes = await gastoNoLimite();
    expect(antes).toBe(0);

    const criada = await chamar(app, "POST", "/api/transactions", imposto(lar, { fixedIncomeId: renda }));
    expect(criada.status).toBe(201);
    expect(criada.corpo.cycleKey).toBe("2026-10");

    const ciclo = await chamar(app, "GET", "/api/cycle/income");
    expect(ciclo.corpo).toMatchObject({
      totalCents: 1_100_000,
      brazilSalariesCents: 400_000,
      keptUsdInvestedCents: 400_000,
      paidFromUsdCents: 300_000,
    });
    expect(ciclo.corpo.fixedIncomes[0]).toMatchObject({ keptCents: 400_000, paidCents: 300_000 });
    expect(await gastoNoLimite()).toBe(0);

    const categoria = encodeURIComponent(categoriaDoLar(lar, "impostos"));
    const gastos = await chamar(app, "GET", `/api/reports/2026-10/gastos?categoria=${categoria}`);
    expect(gastos.corpo).toMatchObject({
      totalCents: 300_000,
      year: { year: "2026", totalCents: 300_000 },
      items: [
        { id: criada.corpo.id, spendType: "fixos", channel: "Lançada à mão", categoryName: "Impostos" },
      ],
    });

    const detalhe = await chamar(app, "GET", `/api/transactions/${criada.corpo.id}`);
    expect(detalhe.corpo).toMatchObject({
      manual: true,
      paidFromIncome: "[TEST] Salário em dólar",
      categorizedBy: "pessoa",
      canMarkCardPayment: false,
    });
  });

  it("a base do limite do ciclo seguinte é o salário já sem o imposto", async () => {
    const lar = await criarLar();
    await prepararCiclos(lar);
    const renda = await criarSalarioEmDolar(lar, "2026-09");
    await chamar(
      appDoLar(lar),
      "POST",
      "/api/transactions",
      imposto(lar, { fixedIncomeId: renda, date: "2026-09-20" }),
    );
    expect((await computeLimitBase(dbDeTeste(), lar.householdId, "2026-10")).totalCents).toBe(800_000);
  });
});

describe("despesa do dia a dia", () => {
  it("conta no limite, vai para o ciclo do dia dela e soma no ano; apagar desfaz tudo", async () => {
    const lar = await criarLar();
    await prepararCiclos(lar);
    const app = appDoLar(lar);
    const mercado = { categoryId: categoriaDoLar(lar, "mercado"), amountCents: 5_000 };
    const deHoje = await chamar(app, "POST", "/api/transactions", imposto(lar, mercado));
    // O calendário do lar não chegava a janeiro: o lançamento o estende.
    const deJaneiro = await chamar(
      app,
      "POST",
      "/api/transactions",
      imposto(lar, { ...mercado, date: "2026-01-20" }),
    );
    expect(deJaneiro.corpo.cycleKey).toBe("2026-01");
    expect((await chamar(app, "GET", "/api/cycle/summary")).corpo.spentCents).toBe(5_000);
    const gastos = async () => (await chamar(app, "GET", "/api/reports/2026-10/gastos")).corpo;
    expect(await gastos()).toMatchObject({ totalCents: 5_000, year: { totalCents: 10_000 } });

    expect((await chamar(app, "DELETE", `/api/transactions/${deHoje.corpo.id}`)).status).toBe(204);
    expect((await chamar(app, "DELETE", `/api/transactions/${deHoje.corpo.id}`)).status).toBe(404);
    expect((await chamar(app, "GET", `/api/transactions/${deHoje.corpo.id}`)).status).toBe(404);
    expect((await chamar(app, "GET", "/api/cycle/summary")).corpo.spentCents).toBe(0);
  });

  it("recusa o que não vale, com o campo de cada erro", async () => {
    const lar = await criarLar();
    await prepararCiclos(lar);
    const app = appDoLar(lar);
    const emReais = crypto.randomUUID();
    await env.DB.prepare(
      `INSERT INTO fixed_incomes (id, household_id, name, currency, amount_cents, usual_day, arrival, kept_usd_is_investment)
       VALUES (?, ?, '[TEST] CLT', 'BRL', 500000, 5, 'manual', 0)`,
    )
      .bind(emReais, lar.householdId)
      .run();
    const casos: [Record<string, unknown>, string][] = [
      [{ description: "   " }, "description"],
      [{ amountCents: 0 }, "amountCents"],
      [{ amountCents: 10.5 }, "amountCents"],
      [{ date: "2026-11-11" }, "date"],
      [{ date: "2024-12-31" }, "date"],
      [{ date: "2026-02-30" }, "date"],
      [{ categoryId: "nao-existe" }, "categoryId"],
      [{ fixedIncomeId: emReais }, "fixedIncomeId"],
    ];
    for (const [extra, campo] of casos) {
      const resposta = await chamar(app, "POST", "/api/transactions", imposto(lar, extra));
      expect(resposta.status, campo).toBe(422);
      expect(Object.keys(resposta.corpo.fields), campo).toEqual([campo]);
    }
    const gravadas = await env.DB.prepare("SELECT COUNT(*) AS n FROM transactions").first();
    expect(gravadas).toEqual({ n: 0 });
  });

  it("só o que foi lançado à mão se apaga, e só no próprio lar", async () => {
    const lar = await criarLar();
    await prepararCiclos(lar);
    const doBanco = await inserirTransacao(lar, {
      movement: "boleto",
      amountCents: -1_000,
      descricao: "[TEST] Boleto",
      localDate: "2026-10-20",
    });
    const app = appDoLar(lar);
    expect((await chamar(app, "DELETE", `/api/transactions/${doBanco}`)).status).toBe(404);
    const { corpo } = await chamar(app, "POST", "/api/transactions", imposto(lar));
    const vizinho = appDoLar(await criarOutroLar());
    expect((await chamar(vizinho, "DELETE", `/api/transactions/${corpo.id}`)).status).toBe(404);
    expect((await chamar(app, "GET", `/api/transactions/${corpo.id}`)).status).toBe(200);
    expect((await chamar(app, "GET", `/api/transactions/${doBanco}`)).corpo.manual).toBe(false);
  });
});

describe("o banco interno das despesas lançadas à mão", () => {
  it("não aparece nas conexões, não entra na sincronização, e a classificação do banco não mexe na despesa", async () => {
    const lar = await criarLar();
    await prepararCiclos(lar);
    const app = appDoLar(lar);
    const { corpo } = await chamar(app, "POST", "/api/transactions", imposto(lar));
    const conexoes = await chamar(app, "GET", "/api/pluggy-connections");
    expect(conexoes.status).toBe(200);
    expect(conexoes.corpo.connections.map((c: { label: string }) => c.label)).toEqual(["[TEST] Conexão"]);
    const doBanco = `/api/bank-items/manual:${lar.householdId}`;
    expect((await chamar(app, "GET", doBanco)).status).toBe(404);
    expect((await chamar(app, "POST", `${doBanco}/reconnect`)).status).toBe(404);
    const daConexao = `/api/pluggy-connections/manual:${lar.householdId}`;
    const chaves = { clientId: crypto.randomUUID(), clientSecret: crypto.randomUUID() };
    expect((await chamar(app, "PUT", `${daConexao}/keys`, chaves)).status).toBe(404);
    const agendaveis = await env.DB.prepare(SQL_AGENDAR).bind(AGORA).all<{ bank_item_id: string }>();
    expect(agendaveis.results.some((b) => b.bank_item_id.startsWith("manual:"))).toBe(false);

    // Entrada de mesmo valor no mesmo dia: numa saída do banco seria o par de uma transferência interna.
    const entrada = await inserirTransacao(lar, {
      movement: "pix_recebido",
      amountCents: 300_000,
      descricao: "[TEST] Pix de mesmo valor",
      localDate: "2026-10-20",
    });
    await afterIngest(dbDeTeste(), {
      householdId: lar.householdId,
      bankItemId: lar.bankItemId,
      insertedIds: [entrada],
      updatedIds: [],
      now: AGORA,
    });
    const linha = await env.DB.prepare("SELECT movement FROM transactions WHERE id = ?")
      .bind(corpo.id)
      .first();
    expect(linha).toEqual({ movement: "outro" });
  });
});

describe("a despesa lançada à mão não rouba o par de um lançamento do banco", () => {
  it("fatura paga por Pix, e uma despesa manual de mesmo valor na véspera: o Pix segue fora dos gastos", async () => {
    const lar = await criarLar();
    await prepararCiclos(lar);
    const app = appDoLar(lar);
    const despesa = imposto(lar, { amountCents: 100_000, date: "2026-10-30" });
    expect((await chamar(app, "POST", "/api/transactions", despesa)).status).toBe(201);
    const comum = { localDate: "2026-10-31", descricao: "[TEST] Pagamento recebido" };
    const pix = await inserirTransacao(lar, { ...comum, movement: "pix_enviado", amountCents: -100_000 });
    const noCartao = await inserirTransacao(lar, {
      ...comum,
      na: "cartao",
      movement: "pagamento_fatura",
      amountCents: 100_000,
    });
    await env.DB.prepare("UPDATE transactions SET provider_category = 'Credit card payment' WHERE id = ?")
      .bind(noCartao)
      .run();
    const doPix = () => env.DB.prepare("SELECT movement FROM transactions WHERE id = ?").bind(pix).first();

    await afterIngest(dbDeTeste(), {
      householdId: lar.householdId,
      bankItemId: lar.bankItemId,
      insertedIds: [pix, noCartao],
      updatedIds: [],
      now: AGORA,
    });
    expect(await doPix()).toEqual({ movement: "pagamento_fatura" });
    // A conciliação do fim da atualização lê por faixa de datas, noutra consulta.
    await reconcileHousehold(dbDeTeste(), lar.householdId, HOJE, AGORA);
    expect(await doPix()).toEqual({ movement: "pagamento_fatura" });
    expect((await chamar(app, "GET", "/api/cycle/summary")).corpo.spentCents).toBe(100_000);
  });
});

describe("migração 0024: a categoria Impostos nos lares que já existem", () => {
  it("entra uma vez, com o id da semente; lar sem categorias e lar que já tem a sua ficam como estão", async () => {
    const lar = await criarLar();
    const semNada = await criarOutroLar();
    const comASua = await criarOutroLar();
    const apagar = env.DB.prepare("DELETE FROM categories WHERE id = ?").bind(
      categoriaDoLar(lar, "impostos"),
    );
    const propria = env.DB.prepare(
      "INSERT INTO categories (id, household_id, name, color) VALUES ('[TEST] propria', ?, 'Imposto', '#8794A8')",
    ).bind(comASua.householdId);
    await env.DB.batch([apagar, propria]);
    const migracao = env.TEST_MIGRATIONS.find((m) => m.name.startsWith("0024_"));
    for (const comando of migracao?.queries ?? []) await env.DB.prepare(comando).run();
    const linhas = await env.DB.prepare(
      "SELECT id, household_id, default_spend_type FROM categories WHERE LOWER(name) LIKE 'imposto%' ORDER BY id",
    ).all();
    expect(linhas.results).toEqual([
      { id: "[TEST] propria", household_id: comASua.householdId, default_spend_type: null },
      { id: categoriaDoLar(lar, "impostos"), household_id: lar.householdId, default_spend_type: "fixos" },
    ]);
    const doVazio = await env.DB.prepare("SELECT COUNT(*) AS n FROM categories WHERE household_id = ?")
      .bind(semNada.householdId)
      .first();
    expect(doVazio).toEqual({ n: 0 });
  });
});
