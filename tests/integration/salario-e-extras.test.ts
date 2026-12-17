import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/worker/app";
import { afterIngest } from "../../src/worker/bank/after-ingest";
import { historicoDaEntradaStmts } from "../../src/worker/income/classification-entradas";
import { aquecerOPortao, semearPronto } from "./helpers/app";
import {
  appDoLar,
  chamar,
  criarPix,
  criarRenda,
  dbDeTeste,
  linhaDa,
  prepararCiclos,
  recebimentosDa,
  sugerir,
} from "./helpers/pix-recebido";
import { AGORA, criarLar, inserirTransacao, type Lar, receberSalario } from "./helpers/regras";

// Salário e extras (TASK-0219): a divisão de um depósito, o lembrar pelo texto do extrato e a base do limite por renda.
// Dados [TEST]. O ciclo 2026-10 (início 11/10) é o de AGORA.

beforeEach(async () => {
  await semearPronto(env.DB);
  await aquecerOPortao(createApp({}));
});

// Depósito que o banco manda sem contraparte (movimento "outro").
const criarDeposito = (lar: Lar, valor: number, descricao: string, extras: { backfill?: boolean } = {}) =>
  criarPix(lar, valor, null, { movement: "outro", descricao, ...extras });

const rota = (id: string) => `/api/transactions/${id}/income-classification`;

describe("dividir o depósito: quanto é salário e quanto é extra", () => {
  it("6.000,00 com 1.500,00 de 13º: 4.500,00 de salário, 1.500,00 na variável, e a lista mostra o extra", async () => {
    const lar = await criarLar();
    await prepararCiclos(lar);
    const renda = await criarRenda(lar, "[TEST] Salário", 450_000);
    const deposito = await criarDeposito(lar, 600_000, "[TEST] PAGTO SALARIO");
    const app = appDoLar(lar);
    const escolha = { option: "salario", fixedIncomeId: renda, extraCents: 150_000 };

    const previa = await chamar(app, "POST", `${rota(deposito)}/preview`, escolha);
    expect(previa.corpo).toMatchObject({ beforeCents: 0, afterCents: 600_000 });

    const gravou = await chamar(app, "PUT", rota(deposito), { ...escolha, remember: false });
    expect(gravou.status).toBe(200);
    expect(gravou.corpo.cycleIncomeCents).toBe(600_000);

    const ciclo = await chamar(app, "GET", "/api/cycle/income");
    expect(ciclo.corpo).toMatchObject({ brazilSalariesCents: 450_000, variableCents: 150_000 });
    expect(ciclo.corpo.fixedIncomes[0]).toMatchObject({
      broughtCents: 450_000,
      receipts: [{ amountCents: 600_000, extraCents: 150_000, originalDescription: "[TEST] PAGTO SALARIO" }],
    });

    const entradas = await chamar(app, "GET", "/api/cycle/income/entries");
    expect(entradas.corpo.variable).toMatchObject([
      { transactionId: deposito, amountCents: 150_000, incomeSubtype: "extra_do_salario" },
    ]);

    // Reabrir traz a divisão; gravar de novo sem extra a desfaz.
    expect((await chamar(app, "GET", rota(deposito))).corpo.classification).toMatchObject({
      option: "salario",
      fixedIncomeId: renda,
      extraCents: 150_000,
    });
    await chamar(app, "PUT", rota(deposito), { option: "salario", fixedIncomeId: renda, remember: false });
    expect((await chamar(app, "GET", "/api/cycle/income")).corpo).toMatchObject({
      brazilSalariesCents: 600_000,
      variableCents: 0,
    });
  });

  it("o extra precisa ser menor que o valor: igual dá 422 no campo e nada é gravado; negativo ou quebrado também é recusado", async () => {
    const lar = await criarLar();
    await prepararCiclos(lar);
    const renda = await criarRenda(lar, "[TEST] Salário");
    const deposito = await criarDeposito(lar, 600_000, "[TEST] PAGTO SALARIO");
    const gravar = (extraCents: number) =>
      chamar(appDoLar(lar), "PUT", rota(deposito), {
        option: "salario",
        fixedIncomeId: renda,
        extraCents,
        remember: false,
      });
    const igual = await gravar(600_000);
    expect(igual.status).toBe(422);
    expect(igual.corpo.fields.extraCents).toBe("O extra precisa ser menor que o valor que entrou.");
    expect((await gravar(-1)).status).toBe(422);
    expect((await gravar(10.5)).status).toBe(422);
    expect((await linhaDa(deposito))?.income_kind).toBeNull();
  });
});

describe("lembrar um depósito sem contraparte, pelo texto do extrato", () => {
  it("a regra alcança o histórico e o próximo depósito com o mesmo texto, e não leva o extra nem outro texto", async () => {
    const lar = await criarLar();
    await prepararCiclos(lar);
    const renda = await criarRenda(lar, "[TEST] Salário");
    const deposito = await criarDeposito(lar, 600_000, "[TEST] Pagto Salario");
    const historico = await criarDeposito(lar, 450_000, "[TEST] PAGTO SALARIO", { backfill: true });
    const outro = await criarDeposito(lar, 300_000, "[TEST] PAGTO FERIAS");
    const app = appDoLar(lar);

    const gravou = await chamar(app, "PUT", rota(deposito), {
      option: "salario",
      fixedIncomeId: renda,
      extraCents: 150_000,
      remember: true,
    });
    expect(gravou.status).toBe(200);
    expect(gravou.corpo.alsoResolved).toEqual([historico]);
    expect((await linhaDa(outro))?.income_kind).toBeNull();

    const proximo = await inserirTransacao(lar, {
      movement: "outro",
      amountCents: 460_000,
      descricao: "[TEST] PAGTO SALARIO",
      localDate: "2026-10-20",
    });
    await afterIngest(dbDeTeste(), {
      householdId: lar.householdId,
      bankItemId: lar.bankItemId,
      insertedIds: [proximo],
      updatedIds: [],
      now: AGORA,
    });
    expect(await linhaDa(proximo)).toMatchObject({
      income_kind: "parte_salario",
      fixed_income_id: renda,
      categorized_by: "regra",
    });
    const extras = await env.DB.prepare(
      "SELECT transaction_id, extra_cents FROM fixed_income_receipts WHERE extra_cents > 0",
    ).all();
    expect(extras.results).toEqual([{ transaction_id: deposito, extra_cents: 150_000 }]);

    const tela = await chamar(app, "GET", rota(deposito));
    expect(tela.corpo.rule.id).toBe(gravou.corpo.rule.id);
  });
});

describe("aceitar a sugestão de salário na fila alcança o histórico", () => {
  it("o histórico é classificado, fica fora dos iguais da resposta, e desfazer a entrada o devolve", async () => {
    const lar = await criarLar();
    await prepararCiclos(lar);
    const renda = await criarRenda(lar, "[TEST] Salário");
    const aceita = await criarDeposito(lar, 600_000, "[TEST] PAGTO SALARIO");
    const historico = await criarDeposito(lar, 450_000, "[TEST] PAGTO SALARIO", { backfill: true });
    await sugerir(aceita, { kind: "parte_salario", rendaId: renda });
    const app = appDoLar(lar);

    const aceite = await chamar(app, "POST", "/api/categorization/accept", { transactionIds: [aceita] });
    expect(aceite.corpo.accepted).toMatchObject([{ transactionId: aceita }]);
    expect(aceite.corpo.alsoResolved).toEqual([]);
    expect(await linhaDa(historico)).toMatchObject({ income_kind: "parte_salario", fixed_income_id: renda });

    await chamar(app, "POST", "/api/categorization/undo", {
      items: [{ transactionId: aceita, categoryId: null }],
    });
    expect((await linhaDa(historico))?.income_kind).toBeNull();
    const sobra = await env.DB.prepare("SELECT COUNT(*) AS n FROM fixed_income_receipts").first();
    expect(sobra).toEqual({ n: 0 });
  });
});

describe("o texto da renda vence o que a IA classificou sozinha (TASK-0222)", () => {
  it("salvar a renda liga o que a IA pôs em variável, reembolso ou outra renda; o que a pessoa escolheu fica", async () => {
    const lar = await criarLar();
    await prepararCiclos(lar);
    const db = dbDeTeste();
    const outraRenda = await criarRenda(lar, "[TEST] Outra renda");
    const daIa =
      (kind: string, extras: { subtipo?: string; rendaId?: string } = {}) =>
      async (valor: number) => {
        const id = await criarDeposito(lar, valor, "[TEST] PAGTO ADIANT SALARIAL", { backfill: true });
        await sugerir(id, { kind, ...extras });
        await db.$client.batch(historicoDaEntradaStmts(db, lar.householdId, id, AGORA));
        expect(await linhaDa(id)).toMatchObject({ income_kind: kind, categorized_by: "ia" });
        return id;
      };
    const ligar = async () => [
      await daIa("variavel", { subtipo: "outro" })(100_000),
      await daIa("reembolso")(200_000),
      await daIa("parte_salario", { rendaId: outraRenda })(300_000),
    ];
    const primeiros = await ligar();
    const app = appDoLar(lar);
    const daPessoa = await criarDeposito(lar, 50_000, "[TEST] PAGTO ADIANT SALARIAL");
    await chamar(app, "PUT", rota(daPessoa), {
      option: "variavel",
      incomeSubtype: "venda",
      remember: false,
    });
    const outroTexto = await criarDeposito(lar, 70_000, "[TEST] CASHBACK", { backfill: true });
    await env.DB.prepare(
      "UPDATE transactions SET income_kind = 'variavel', income_subtype = 'cashback', categorized_by = 'ia', categorized_at = ? WHERE id = ?",
    )
      .bind(AGORA, outroTexto)
      .run();

    const criada = await chamar(app, "POST", "/api/fixed-incomes", {
      name: "[TEST] Salário",
      currency: "BRL",
      amountCents: 600_000,
      usualDay: 5,
      arrival: "auto",
      statementText: "salari",
    });
    expect(criada.status).toBe(201);
    const id = criada.corpo.fixedIncome.id;
    const conferir = async (ids: string[]) => {
      for (const deposito of ids) {
        expect(await linhaDa(deposito)).toMatchObject({
          income_kind: "parte_salario",
          income_subtype: null,
          fixed_income_id: id,
          hidden: 0,
          hidden_reason: null,
          categorized_by: "regra",
        });
        expect(await recebimentosDa(deposito)).toEqual([{ fixed_income_id: id, confirmed_by: "extrato" }]);
      }
    };
    await conferir(primeiros);
    expect(await linhaDa(daPessoa)).toMatchObject({ income_kind: "variavel", categorized_by: lar.memberId });
    expect(await linhaDa(outroTexto)).toMatchObject({ income_kind: "variavel", categorized_by: "ia" });

    // Histórico que a IA classificou depois: salvar a renda de novo, sem mudar o texto, também liga.
    const segundos = await ligar();
    expect((await chamar(app, "PATCH", `/api/fixed-incomes/${id}`, { usualDay: 6 })).status).toBe(200);
    await conferir([...primeiros, ...segundos]);
  });
});

describe("GET /api/cycle/income: a base do limite de cada renda e os ciclos vizinhos", () => {
  it("média de 3 e de 12, aviso de acima do normal, e as setas param no ciclo de hoje", async () => {
    const lar = await criarLar();
    const { ensureCalendar } = await import("../../src/worker/cycle/calendar");
    await ensureCalendar(dbDeTeste(), lar.householdId, "2026-06-15", "2026-11-30");
    const rendaId = await receberSalario(lar, 100_000, { ciclo: "2026-06" });
    await receberSalario(lar, 400_000, { ciclo: "2026-07", rendaId });
    await receberSalario(lar, 400_000, { ciclo: "2026-08", rendaId });
    await receberSalario(lar, 400_000, { ciclo: "2026-09", rendaId });
    await receberSalario(lar, 600_000, { ciclo: "2026-10", rendaId });
    const app = appDoLar(lar);

    const hoje = await chamar(app, "GET", "/api/cycle/income");
    expect(hoje.corpo).toMatchObject({ cycleKey: "2026-10", prevCycleKey: "2026-09", nextCycleKey: null });
    expect(hoje.corpo.fixedIncomes[0].limit).toEqual({
      basis: "media3",
      baseCents: 400_000,
      average12Cents: 325_000,
      aboveUsual: true,
    });

    const anterior = await chamar(app, "GET", "/api/cycle/income?cycleKey=2026-09");
    expect(anterior.corpo).toMatchObject({ prevCycleKey: "2026-08", nextCycleKey: "2026-10" });
    expect(anterior.corpo.fixedIncomes[0].limit).toMatchObject({ baseCents: 300_000, aboveUsual: false });
  });

  it("a base escolhida no cadastro vai e volta; uma opção que não existe dá 422", async () => {
    const lar = await criarLar();
    const app = appDoLar(lar);
    const criada = await chamar(app, "POST", "/api/fixed-incomes", {
      name: "[TEST] Salário",
      currency: "BRL",
      amountCents: 500_000,
      usualDay: 5,
      arrival: "manual",
      limitBasis: "ultimo",
    });
    const id = criada.corpo.fixedIncome?.id ?? criada.corpo.id;
    const trocada = await chamar(app, "PATCH", `/api/fixed-incomes/${id}`, { limitBasis: "media12" });
    expect(trocada.status).toBe(200);
    expect((await chamar(app, "GET", "/api/fixed-incomes")).corpo.fixedIncomes[0].limitBasis).toBe("media12");
    const errada = await chamar(app, "PATCH", `/api/fixed-incomes/${id}`, { limitBasis: "media6" });
    expect(errada.status).toBe(422);
  });
});
