import { expect, type Page, test } from "@playwright/test";
import { addDays } from "../../src/shared/cycle";
import { formatDayMonth } from "../../src/shared/format/dates";
import { todayInSaoPaulo } from "../../src/shared/sao-paulo-date";
import { executaSql } from "./helpers/db";
import { LAR_DA_INSTALACAO_PRONTA, semeiaSessaoDaInstalacaoPronta, signUpAndSignIn } from "./helpers/sessao";
import { semearInstalacaoPronta } from "./helpers/setup";

// Tela Renda (TASK-0904), cenários 1, 2, 4, 6, 9 e 13, contra o Worker real da instalação pronta, nas três larguras
// (celular 390, tablet 834 e desktop 1440: um projeto do Playwright cada). O ciclo é o de hoje (dia de São Paulo), lido
// da própria API. Dados [TEST], com `e2e-renda-` no id. O lar é um só para todas as specs: cada teste apaga as rendas
// fixas do lar (como a spec de renda fixa) e esconde as transações dos outros no ciclo (removed_at com uma marca), e o
// afterAll devolve o que escondeu e apaga o que é desta spec.

const LAR = LAR_DA_INSTALACAO_PRONTA;
const MARCA_DE_ESCONDIDA = "2099-01-01T00:00:00.000Z";
const HOJE = todayInSaoPaulo(new Date());

const q = (valor: string | number | null): string =>
  valor === null ? "NULL" : typeof valor === "number" ? String(valor) : `'${valor.replace(/'/g, "''")}'`;

type Ciclo = { cycleKey: string; startsOn: string; endsOn: string };

type Transacao = {
  id: string;
  movement?: string;
  valor: number;
  dia: string;
  contraparte?: string | null;
  nome?: string | null;
  kind?: string | null;
  subtipo?: string | null;
  oculta?: "reembolso_terceiros" | null;
  cartao?: boolean;
  rendaId?: string | null;
};

type Renda = {
  id: string;
  nome: string;
  moeda?: "BRL" | "USD";
  valor: number;
  forma: "auto" | "partes" | "manual";
  texto?: string | null;
  investimento?: boolean;
};

type Recebimento = {
  id: string;
  rendaId: string;
  valor: number;
  dia: string;
  tx?: string | null;
  por: "extrato" | "pessoa";
  fx?: number | null;
};

async function lerCiclo(page: Page): Promise<Ciclo> {
  const resposta = await page.request.get("/api/cycle/income");
  expect(resposta.ok()).toBe(true);
  const corpo = (await resposta.json()) as Ciclo;
  return { cycleKey: corpo.cycleKey, startsOn: corpo.startsOn, endsOn: corpo.endsOn };
}

const AGORA = "2026-11-01T15:00:00.000Z";

function sqlDeTransacao(ciclo: Ciclo, t: Transacao): string {
  const banco = t.cartao ? "e2e-renda-banco-nu" : "e2e-renda-banco";
  return `INSERT INTO transactions (id, household_id, external_id, bank_item_id, account_id, card_id, movement, occurred_at, local_date, amount_cents, original_description, counterparty_name, counterparty_doc_masked, custom_name, cycle_key, income_kind, income_subtype, fixed_income_id, hidden, hidden_reason, last_seen_at) VALUES (${q(t.id)}, ${q(LAR)}, ${q(`[TEST] ext-${t.id}`)}, ${q(banco)}, ${t.cartao ? "NULL" : "'e2e-renda-conta'"}, ${t.cartao ? "'e2e-renda-cartao'" : "NULL"}, ${q(t.movement ?? "pix_recebido")}, ${q(`${t.dia}T15:00:00.000Z`)}, ${q(t.dia)}, ${t.valor}, ${q(`[TEST] ${t.id}`)}, ${q(t.contraparte ?? null)}, ${t.contraparte ? "'***.123.456-**'" : "NULL"}, ${q(t.nome ?? null)}, ${q(ciclo.cycleKey)}, ${q(t.kind ?? null)}, ${q(t.subtipo ?? null)}, ${q(t.rendaId ?? null)}, ${t.oculta ? 1 : 0}, ${q(t.oculta ?? null)}, ${q(AGORA)})`;
}

const sqlDeRenda = (r: Renda): string =>
  `INSERT INTO fixed_incomes (id, household_id, name, currency, amount_cents, usual_day, arrival, statement_text, kept_usd_is_investment, archived_at) VALUES (${q(r.id)}, ${q(LAR)}, ${q(r.nome)}, ${q(r.moeda ?? "BRL")}, ${r.valor}, 5, ${q(r.forma)}, ${q(r.texto ?? null)}, ${r.investimento ? 1 : 0}, NULL)`;

const sqlDeRecebimento = (ciclo: Ciclo, r: Recebimento): string =>
  `INSERT INTO fixed_income_receipts (id, fixed_income_id, cycle_key, transaction_id, amount_cents, received_on, fx_rate, fx_date, confirmed_by) VALUES (${q(r.id)}, ${q(r.rendaId)}, ${q(ciclo.cycleKey)}, ${q(r.tx ?? null)}, ${r.valor}, ${q(r.dia)}, ${q(r.fx ?? null)}, ${q(r.fx ? r.dia : null)}, ${q(r.por)})`;

// Limpa o lar (rendas e recebimentos), esconde as transações dos outros no ciclo, planta a base e o que o teste pede.
function semeia(
  ciclo: Ciclo,
  itens: { rendas?: Renda[]; transacoes?: Transacao[]; recebimentos?: Recebimento[] },
): void {
  executaSql(
    "pronta",
    [
      "DELETE FROM fixed_income_receipts WHERE id LIKE 'e2e-renda-%'",
      `DELETE FROM fixed_income_receipts WHERE fixed_income_id IN (SELECT id FROM fixed_incomes WHERE household_id = ${q(LAR)})`,
      `DELETE FROM fixed_incomes WHERE household_id = ${q(LAR)}`,
      "DELETE FROM transactions WHERE id LIKE 'e2e-renda-%'",
      `UPDATE transactions SET removed_at = ${q(MARCA_DE_ESCONDIDA)} WHERE household_id = ${q(LAR)} AND cycle_key = ${q(ciclo.cycleKey)} AND removed_at IS NULL`,
      `INSERT OR IGNORE INTO pluggy_connections (id, household_id, label, created_at) VALUES ('e2e-renda-conexao', ${q(LAR)}, '[TEST] Conexão Renda', ${q(AGORA)})`,
      `INSERT OR IGNORE INTO bank_items (id, connection_id, institution_name, created_at) VALUES ('e2e-renda-banco', 'e2e-renda-conexao', '[TEST] Inter', ${q(AGORA)})`,
      `INSERT OR IGNORE INTO bank_items (id, connection_id, institution_name, created_at) VALUES ('e2e-renda-banco-nu', 'e2e-renda-conexao', '[TEST] Nubank', ${q(AGORA)})`,
      `INSERT OR IGNORE INTO accounts (id, bank_item_id, kind, name, balance_cents, overdraft_used_cents, balance_at) VALUES ('e2e-renda-conta', 'e2e-renda-banco', 'corrente', '[TEST] Conta Renda', 0, 0, ${q(AGORA)})`,
      "INSERT OR IGNORE INTO cards (id, bank_item_id, last4, name) VALUES ('e2e-renda-cartao', 'e2e-renda-banco-nu', '1234', '[TEST] Cartão Renda')",
      ...(itens.rendas ?? []).map(sqlDeRenda),
      ...(itens.transacoes ?? []).map((t) => sqlDeTransacao(ciclo, t)),
      ...(itens.recebimentos ?? []).map((r) => sqlDeRecebimento(ciclo, r)),
    ].join("; "),
  );
}

async function abreARenda(page: Page): Promise<void> {
  await page.goto("/renda");
  await expect(page.getByRole("heading", { name: "Renda", exact: true })).toBeVisible();
  await expect(page.getByText("Renda total do ciclo")).toBeVisible();
}

const valor = (page: Page, texto: string) => page.getByRole("img", { name: texto, exact: true });

test.describe("Renda", () => {
  test.setTimeout(120_000);

  test.beforeAll(() => {
    semearInstalacaoPronta();
    semeiaSessaoDaInstalacaoPronta();
  });

  test.afterAll(() => {
    executaSql(
      "pronta",
      [
        "DELETE FROM fixed_income_receipts WHERE id LIKE 'e2e-renda-%'",
        `DELETE FROM fixed_income_receipts WHERE fixed_income_id IN (SELECT id FROM fixed_incomes WHERE household_id = ${q(LAR)})`,
        `DELETE FROM fixed_incomes WHERE household_id = ${q(LAR)}`,
        "DELETE FROM transactions WHERE id LIKE 'e2e-renda-%'",
        `UPDATE transactions SET removed_at = NULL WHERE household_id = ${q(LAR)} AND removed_at = ${q(MARCA_DE_ESCONDIDA)}`,
        "DELETE FROM cards WHERE id = 'e2e-renda-cartao'",
        "DELETE FROM accounts WHERE id = 'e2e-renda-conta'",
        "DELETE FROM bank_items WHERE id IN ('e2e-renda-banco', 'e2e-renda-banco-nu')",
        "DELETE FROM pluggy_connections WHERE id = 'e2e-renda-conexao'",
      ].join("; "),
    );
  });

  test.beforeEach(async ({ page }) => {
    await signUpAndSignIn(page);
  });

  test("cenário 1: o protótipo, com o dólar em partes, a variável e o reembolso riscado", async ({
    page,
  }, info) => {
    const p = info.project.name;
    const ciclo = await lerCiclo(page);
    const dia = (n: number) => addDays(ciclo.startsOn, n);
    semeia(ciclo, {
      rendas: [
        {
          id: `e2e-renda-${p}-clt`,
          nome: "[TEST] Salário CLT",
          valor: 500_000,
          forma: "auto",
          texto: "[TEST] CLT SA",
        },
        {
          id: `e2e-renda-${p}-usd`,
          nome: "[TEST] Salário em dólar",
          moeda: "USD",
          valor: 200_000,
          forma: "partes",
          texto: "[TEST] HIGLOBE",
          investimento: true,
        },
      ],
      transacoes: [
        {
          id: `e2e-renda-${p}-t-clt`,
          valor: 500_000,
          dia: dia(1),
          kind: "parte_salario",
          rendaId: `e2e-renda-${p}-clt`,
        },
        {
          id: `e2e-renda-${p}-t-usd1`,
          nome: "[TEST] HIGLOBE",
          valor: 400_000,
          dia: dia(1),
          kind: "parte_salario",
          rendaId: `e2e-renda-${p}-usd`,
        },
        {
          id: `e2e-renda-${p}-t-usd2`,
          valor: 200_000,
          dia: dia(4),
          kind: "parte_salario",
          rendaId: `e2e-renda-${p}-usd`,
          cartao: true,
          contraparte: "[TEST] TERCEIRO",
        },
        {
          id: `e2e-renda-${p}-t-v1`,
          valor: 35_000,
          dia: dia(2),
          kind: "variavel",
          subtipo: "venda",
          nome: "[TEST] Venda no OLX",
        },
        {
          id: `e2e-renda-${p}-t-v2`,
          valor: 12_000,
          dia: dia(3),
          kind: "variavel",
          subtipo: "venda",
          contraparte: "[TEST] PEDRO A",
        },
        { id: `e2e-renda-${p}-t-v3`, valor: 8_640, dia: dia(5), movement: "rendimento" },
        {
          id: `e2e-renda-${p}-t-v4`,
          valor: 1_230,
          dia: dia(6),
          kind: "variavel",
          subtipo: "cashback",
          nome: "[TEST] Cashback",
        },
        {
          id: `e2e-renda-${p}-t-reemb`,
          valor: 25_000,
          dia: dia(7),
          kind: "variavel",
          oculta: "reembolso_terceiros",
          contraparte: "[TEST] MARIANA S",
        },
      ],
      recebimentos: [
        {
          id: `e2e-renda-${p}-r-clt`,
          rendaId: `e2e-renda-${p}-clt`,
          valor: 500_000,
          dia: dia(1),
          tx: `e2e-renda-${p}-t-clt`,
          por: "extrato",
        },
        {
          id: `e2e-renda-${p}-r-u1`,
          rendaId: `e2e-renda-${p}-usd`,
          valor: 400_000,
          dia: dia(1),
          tx: `e2e-renda-${p}-t-usd1`,
          por: "extrato",
          fx: 55_000,
        },
        {
          id: `e2e-renda-${p}-r-u2`,
          rendaId: `e2e-renda-${p}-usd`,
          valor: 200_000,
          dia: dia(4),
          tx: `e2e-renda-${p}-t-usd2`,
          por: "pessoa",
          fx: 55_000,
        },
      ],
    });

    await abreARenda(page);
    await expect(valor(page, "16.568,70")).toBeVisible();
    const legenda = page.locator("dl");
    await expect(legenda.getByRole("img", { name: "11.000,00", exact: true })).toBeVisible();
    await expect(legenda.getByRole("img", { name: "568,70", exact: true })).toBeVisible();
    await expect(legenda.getByRole("img", { name: "5.000,00", exact: true })).toBeVisible();

    // O cartão do dólar: cotação, as duas partes e o que ficou em dólar.
    await expect(
      page.getByText(`Cotação de referência: 5,50 em ${formatDayMonth(dia(1))}, dia em que caiu`),
    ).toBeVisible();
    await expect(page.getByText("[TEST] HIGLOBE")).toBeVisible();
    await expect(page.getByText("Pix de terceiros")).toBeVisible();
    await expect(page.getByText(`${formatDayMonth(dia(4))} · pagou a fatura [TEST] Nubank`)).toBeVisible();
    // O valor de cada parte, à direita (o do servidor, sem soma na tela).
    const parteDoExtrato = page.getByRole("listitem").filter({ hasText: "[TEST] HIGLOBE" });
    await expect(parteDoExtrato.getByText(`${formatDayMonth(dia(1))} · entrou na conta`)).toBeVisible();
    await expect(parteDoExtrato.getByRole("img", { name: "4.000,00", exact: true })).toBeVisible();
    const parteDaFatura = page.getByRole("listitem").filter({ hasText: "pagou a fatura" });
    await expect(parteDaFatura.getByRole("img", { name: "2.000,00", exact: true })).toBeVisible();
    await expect(page.getByText("Ficou em dólar", { exact: true })).toBeVisible();
    await expect(page.getByText("Investimento", { exact: true })).toBeVisible();
    await expect(page.getByText(`Automático pelo Open Finance · ${formatDayMonth(dia(1))}`)).toBeVisible();

    // A variável e o reembolso riscado, fora da soma.
    await expect(page.getByText("[TEST] Venda no OLX")).toBeVisible();
    await expect(page.getByText("Pix de [TEST] PEDRO A")).toBeVisible();
    await expect(page.getByText("Rendimento", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Reembolso de terceiros · fora dos cálculos")).toBeVisible();
    await expect(page.getByText("Para classificar", { exact: true })).toHaveCount(0);

    // Sem rolagem para o lado em nenhuma das larguras.
    const transborda = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(transborda).toBe(false);

    // Desktop: Para classificar | rendas fixas | variável, em três colunas; tablet, em duas.
    const larguraDaJanela = page.viewportSize()?.width ?? 0;
    const caixaDoDolar = await page.getByRole("heading", { name: "[TEST] Salário em dólar" }).boundingBox();
    const caixaDaVariavel = await page.getByRole("heading", { name: "Renda variável" }).boundingBox();
    expect(caixaDoDolar).not.toBeNull();
    expect(caixaDaVariavel).not.toBeNull();
    if (larguraDaJanela >= 834) {
      expect(caixaDaVariavel?.x ?? 0).toBeGreaterThan((caixaDoDolar?.x ?? 0) + 100);
    } else {
      expect(caixaDaVariavel?.y ?? 0).toBeGreaterThan((caixaDoDolar?.y ?? 0) + 100);
    }
  });

  test("cenário 2: Renda variável abre o Pix recebido com a opção marcada, e salvar volta com o total novo", async ({
    page,
  }, info) => {
    const p = info.project.name;
    const ciclo = await lerCiclo(page);
    semeia(ciclo, {
      transacoes: [
        {
          id: `e2e-renda-${p}-pend`,
          valor: 150_000,
          dia: addDays(ciclo.startsOn, 2),
          contraparte: "[TEST] MARIANA S",
        },
      ],
    });

    await abreARenda(page);
    await expect(page.getByText("Para classificar", { exact: true })).toBeVisible();
    await expect(
      page.getByText(`${formatDayMonth(addDays(ciclo.startsOn, 2))} · de [TEST] MARIANA S · [TEST] Inter`),
    ).toBeVisible();
    await expect(page.getByText(/^Ver todos os/)).toHaveCount(0);
    await page.getByRole("link", { name: "Renda variável" }).click();

    await expect(page.getByRole("heading", { name: "Pix recebido" })).toBeVisible();
    await expect(page.getByRole("radio", { name: /Renda variável/ })).toHaveAttribute("aria-checked", "true");
    await page.getByRole("button", { name: "Venda" }).click();
    await page.getByRole("button", { name: "Salvar classificação" }).click();

    await page.waitForURL(/\/renda$/);
    await expect(page.getByText("Renda total do ciclo")).toBeVisible();
    await expect(page.getByText("Para classificar", { exact: true })).toHaveCount(0);
    await expect(valor(page, "1.500,00").first()).toBeVisible();
    await expect(page.getByText("Pix de [TEST] MARIANA S")).toBeVisible();
  });

  test("cenário 4: dólar com recebimento e sem cotação mostra US$ e não mostra o que ficou em dólar", async ({
    page,
  }, info) => {
    const p = info.project.name;
    const ciclo = await lerCiclo(page);
    semeia(ciclo, {
      rendas: [
        {
          id: `e2e-renda-${p}-usd`,
          nome: "[TEST] Salário em dólar",
          moeda: "USD",
          valor: 200_000,
          forma: "partes",
          texto: "[TEST] HIGLOBE",
          investimento: true,
        },
      ],
      recebimentos: [
        {
          id: `e2e-renda-${p}-r-u1`,
          rendaId: `e2e-renda-${p}-usd`,
          valor: 100_000,
          dia: ciclo.startsOn,
          por: "pessoa",
        },
      ],
    });

    await abreARenda(page);
    await expect(page.getByText("Cotação de referência: aguardando a do dia em que caiu")).toBeVisible();
    await expect(page.getByText("Renda fixa · US$")).toBeVisible();
    await expect(page.getByText("US$", { exact: false }).first()).toBeVisible();
    await expect(page.getByText("Ficou em dólar", { exact: true })).toHaveCount(0);
    await expect(page.getByText("Lançado à mão")).toBeVisible();
    const parteManual = page.getByRole("listitem").filter({ hasText: "Lançado à mão" });
    await expect(parteManual.getByRole("img", { name: "1.000,00", exact: true })).toBeVisible();
  });

  test("cenário 6: confirmar uma renda manual sobe o total, e Desfazer volta", async ({ page }, info) => {
    const p = info.project.name;
    const ciclo = await lerCiclo(page);
    semeia(ciclo, {
      rendas: [{ id: `e2e-renda-${p}-man`, nome: "[TEST] Renda manual", valor: 300_000, forma: "manual" }],
    });

    await abreARenda(page);
    await expect(page.getByText("Ainda não caiu neste ciclo · costuma cair dia 5")).toBeVisible();
    await expect(page.getByText("previsto", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Confirmar que caiu" }).click();
    await expect(page.getByLabel("Quando caiu")).toHaveValue(HOJE);
    await expect(page.getByLabel("Quanto entrou em reais")).toHaveValue("3.000,00");
    await page.getByRole("button", { name: "Confirmar", exact: true }).click();

    await expect(page.getByText(`Confirmado à mão · ${formatDayMonth(HOJE)}`)).toBeVisible();
    await expect(valor(page, "3.000,00").first()).toBeVisible();
    await expect(page.locator("dl").getByRole("img", { name: "3.000,00", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Desfazer" }).click();
    await expect(page.getByText("Ainda não caiu neste ciclo · costuma cair dia 5")).toBeVisible();
    await expect(page.getByRole("button", { name: "Confirmar que caiu" })).toBeVisible();
    await expect(page.locator("dl").getByRole("img", { name: "3.000,00", exact: true })).toHaveCount(0);
  });

  test("cenário 9: sem renda fixa nem entradas, o convite para cadastrar", async ({ page }) => {
    const ciclo = await lerCiclo(page);
    semeia(ciclo, {});

    await abreARenda(page);
    await expect(
      page.getByText("Cadastre a renda fixa de vocês para o app saber o que esperar."),
    ).toBeVisible();
    await expect(valor(page, "0,00").first()).toBeVisible();
    await page.getByRole("button", { name: "Cadastrar renda fixa" }).click();
    await page.waitForURL(/\/renda\/fixa\?nova=1$/);
    await expect(page.getByRole("heading", { name: "Renda fixa", exact: true })).toBeVisible();
  });

  test("cenário 13: Ficou tudo em dólar grava 0,00, vira Investimento e Desfazer volta", async ({
    page,
  }, info) => {
    const p = info.project.name;
    const rendaId = `e2e-renda-${p}-usd`;
    const ciclo = await lerCiclo(page);
    semeia(ciclo, {
      rendas: [
        {
          id: rendaId,
          nome: "[TEST] Salário em dólar",
          moeda: "USD",
          valor: 200_000,
          forma: "partes",
          texto: "[TEST] HIGLOBE",
          investimento: true,
        },
      ],
    });

    await abreARenda(page);
    await expect(
      page.getByText(
        "Use quando nada foi trazido para o Brasil neste ciclo. O valor entra como Investimento.",
      ),
    ).toBeVisible();
    await page.getByRole("button", { name: "Ficou tudo em dólar" }).click();
    await expect(page.getByLabel("Quando caiu")).toHaveValue(HOJE);
    await expect(page.getByLabel("Quanto entrou em reais")).toHaveCount(0);
    await page.getByRole("button", { name: "Confirmar", exact: true }).click();
    await expect(page.getByText("Ficou tudo em dólar", { exact: true })).toBeVisible();
    await expect(page.getByText(`${formatDayMonth(HOJE)} · confirmado à mão`)).toBeVisible();

    // A cotação do dia chega pelo cron (não roda no E2E): o teste grava a cotação como o cron faria.
    executaSql(
      "pronta",
      `UPDATE fixed_income_receipts SET fx_rate = 55000, fx_date = ${q(HOJE)} WHERE fixed_income_id = ${q(rendaId)} AND fx_rate IS NULL`,
    );
    await page.reload();
    await expect(page.getByText("Renda total do ciclo")).toBeVisible();
    await expect(page.getByText("Ficou em dólar", { exact: true })).toBeVisible();
    await expect(page.getByText("Investimento", { exact: true })).toBeVisible();
    await expect(page.locator("dl").getByRole("img", { name: "11.000,00", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Desfazer" }).click();
    await expect(page.getByRole("button", { name: "Ficou tudo em dólar" })).toBeVisible();
    await expect(page.getByText("Ficou em dólar", { exact: true })).toHaveCount(0);

    // Com o switch de Investimento desligado, o botão não aparece.
    executaSql("pronta", `UPDATE fixed_incomes SET kept_usd_is_investment = 0 WHERE id = ${q(rendaId)}`);
    await page.reload();
    await expect(page.getByText("Renda total do ciclo")).toBeVisible();
    await expect(page.getByRole("button", { name: "Ficou tudo em dólar" })).toHaveCount(0);
  });
});
