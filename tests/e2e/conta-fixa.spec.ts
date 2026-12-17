import { expect, type Page, test } from "@playwright/test";
import { addDays, standardCycle } from "../../src/shared/cycle";
import { todayInSaoPaulo } from "../../src/shared/sao-paulo-date";
import { consultaSql, executaSql } from "./helpers/db";
import { LAR_DA_INSTALACAO_PRONTA, semeiaSessaoDaInstalacaoPronta, signUpAndSignIn } from "./helpers/sessao";
import { semearInstalacaoPronta } from "./helpers/setup";

// Conta fixa (TASK-0406) nas três larguras (celular, tablet e desktop), contra o Worker real da instalação pronta.
// Dados [TEST] com o prefixo e2e-cf-: um banco, uma conta, um cartão e três pagamentos do ciclo de hoje. Contas do mês
// (TASK-0405) ainda não existe: o efeito em Contas do mês se prova pelo banco e pela lista dos pagamentos do ciclo.

const LAR = LAR_DA_INSTALACAO_PRONTA;
const CONEXAO = "e2e-cf-conexao";
const BANCO = "e2e-cf-banco";
const CONTA = "e2e-cf-conta";
const CARTAO = "e2e-cf-cartao";
const CATEGORIA = "e2e-cf-cat-contas";
const NOME_DA_CATEGORIA = "[TEST] Contas E2E CF";
const BOLETO = "[TEST] Boleto CF";
const COMPRA = "[TEST] Academia CF";

const q = (valor: string | number | null): string =>
  valor === null ? "NULL" : typeof valor === "number" ? String(valor) : `'${valor.replace(/'/g, "''")}'`;

const ciclo = () => standardCycle(todayInSaoPaulo(), 11);

function transacao(
  id: string,
  movimento: string,
  valor: number,
  descricao: string,
  noCartao: boolean,
): string {
  const hoje = todayInSaoPaulo();
  return `INSERT INTO transactions (id, household_id, external_id, bank_item_id, account_id, card_id, movement, occurred_at, local_date, amount_cents, original_description, establishment_key, cycle_key, spend_type, spend_type_source, hidden, last_seen_at) VALUES (${q(id)}, ${q(LAR)}, ${q(`e2e-cf-ext-${id}`)}, ${q(BANCO)}, ${q(noCartao ? null : CONTA)}, ${q(noCartao ? CARTAO : null)}, ${q(movimento)}, ${q(`${hoje}T15:00:00.000Z`)}, ${q(hoje)}, ${valor}, ${q(descricao)}, ${q(descricao.toUpperCase())}, ${q(ciclo().key)}, 'prazeres', 'padrao', 0, ${q(new Date().toISOString())})`;
}

function limpa(): string[] {
  return [
    `DELETE FROM fixed_bill_occurrences WHERE fixed_bill_id IN (SELECT id FROM fixed_bills WHERE household_id = ${q(LAR)} AND name LIKE '[TEST]%CF%')`,
    `DELETE FROM fixed_bills WHERE household_id = ${q(LAR)} AND name LIKE '[TEST]%CF%'`,
    `DELETE FROM transactions WHERE id LIKE 'e2e-cf-%'`,
  ];
}

function preparaContas(): void {
  const { key, startsOn, endsOn } = ciclo();
  const anterior = standardCycle(addDays(startsOn, -1), 11);
  const agora = new Date().toISOString();
  executaSql(
    "pronta",
    [
      ...limpa(),
      `INSERT OR IGNORE INTO pluggy_connections (id, household_id, label, created_at) VALUES (${q(CONEXAO)}, ${q(LAR)}, '[TEST] Conexão E2E CF', ${q(agora)})`,
      `INSERT OR IGNORE INTO bank_items (id, connection_id, institution_name, created_at) VALUES (${q(BANCO)}, ${q(CONEXAO)}, '[TEST] Banco E2E CF', ${q(agora)})`,
      `INSERT OR REPLACE INTO accounts (id, bank_item_id, kind, name, balance_cents, overdraft_used_cents, balance_at) VALUES (${q(CONTA)}, ${q(BANCO)}, 'corrente', '[TEST] Conta E2E CF', 0, 0, ${q(agora)})`,
      `INSERT OR REPLACE INTO cards (id, bank_item_id, last4, name) VALUES (${q(CARTAO)}, ${q(BANCO)}, '7788', '[TEST] Cartão E2E CF')`,
      `INSERT OR REPLACE INTO cycles (household_id, key, starts_on, ends_on) VALUES (${q(LAR)}, ${q(anterior.key)}, ${q(anterior.startsOn)}, ${q(anterior.endsOn)})`,
      `INSERT OR REPLACE INTO cycles (household_id, key, starts_on, ends_on) VALUES (${q(LAR)}, ${q(key)}, ${q(startsOn)}, ${q(endsOn)})`,
      `INSERT OR REPLACE INTO categories (id, household_id, name, color, parent_id, default_spend_type, ai_hint, sort, archived_at) VALUES (${q(CATEGORIA)}, ${q(LAR)}, ${q(NOME_DA_CATEGORIA)}, '#22B8E0', NULL, 'conforto', NULL, 0, NULL)`,
      transacao("e2e-cf-boleto", "boleto", -13100, BOLETO, false),
      transacao("e2e-cf-compra", "compra", -9900, COMPRA, true),
    ].join("; "),
  );
}

const contasDoTeste = () =>
  consultaSql(
    "pronta",
    `SELECT id, name, amount_cents, due_day, payment_method, category_id, spend_type, archived_at FROM fixed_bills WHERE household_id = ${q(LAR)} AND name LIKE '[TEST]%CF%' ORDER BY name`,
  );

const ligadaDe = (id: string) =>
  consultaSql("pronta", `SELECT fixed_bill_id AS f FROM transactions WHERE id = ${q(id)}`)[0]?.f ?? null;

test.beforeAll(() => {
  semearInstalacaoPronta();
  semeiaSessaoDaInstalacaoPronta();
});

test.beforeEach(async ({ page }) => {
  await signUpAndSignIn(page);
  preparaContas();
});

test.afterAll(() => {
  const { key } = ciclo();
  const anterior = standardCycle(addDays(ciclo().startsOn, -1), 11);
  executaSql(
    "pronta",
    [
      ...limpa(),
      `DELETE FROM categories WHERE id = ${q(CATEGORIA)}`,
      `DELETE FROM cards WHERE id = ${q(CARTAO)}`,
      `DELETE FROM accounts WHERE id = ${q(CONTA)}`,
      `DELETE FROM bank_items WHERE id = ${q(BANCO)}`,
      `DELETE FROM pluggy_connections WHERE id = ${q(CONEXAO)}`,
      `DELETE FROM cycles WHERE household_id = ${q(LAR)} AND key IN (${q(key)}, ${q(anterior.key)})`,
    ].join("; "),
  );
});

async function semRolagemHorizontal(page: Page): Promise<void> {
  const medida = await page.evaluate(() => ({
    rolagem: document.documentElement.scrollWidth,
    janela: document.documentElement.clientWidth,
  }));
  expect(medida.rolagem).toBeLessThanOrEqual(medida.janela);
}

test("marcar um boleto e uma compra do cartão, ver na lista dos pagamentos e desligar com a confirmação na tela", async ({
  page,
}) => {
  test.setTimeout(120_000);
  // A lista traz o boleto (a compra do cartão fica em Cartões) e leva ao detalhe.
  await page.goto("/contas/pagamentos");
  await expect(page.getByRole("heading", { level: 1, name: "Pagamentos do ciclo" })).toBeVisible();
  await expect(page.getByText("Compras no cartão ficam em Cartões.", { exact: false })).toBeVisible();
  await expect(page.getByText(COMPRA)).toHaveCount(0);
  await semRolagemHorizontal(page);
  await page.getByRole("link", { name: new RegExp(BOLETO.replace("[", "\\[").replace("]", "\\]")) }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Boleto" })).toBeVisible();

  // Liga: a conta nasce do pagamento e aparece o nome dela.
  const chave = page.getByRole("switch", { name: "É conta fixa" });
  await expect(chave).toHaveAttribute("aria-checked", "false");
  await chave.click();
  await expect(page.getByText(`Conta: ${BOLETO}`)).toBeVisible();
  await expect(chave).toHaveAttribute("aria-checked", "true");
  const [conta] = contasDoTeste();
  expect(conta).toMatchObject({ name: BOLETO, payment_method: "boleto", amount_cents: 13100 });
  expect(ligadaDe("e2e-cf-boleto")).toBe(conta?.id);
  expect(
    consultaSql(
      "pronta",
      `SELECT status, paid_transaction_id AS t FROM fixed_bill_occurrences WHERE fixed_bill_id = ${q(String(conta?.id))} AND cycle_key = ${q(ciclo().key)}`,
    ),
  ).toEqual([{ status: "paga", t: "e2e-cf-boleto" }]);

  // A compra do cartão liga pela chave e avisa que não soma de novo no quanto depositar.
  await page.goto("/compras/e2e-cf-compra");
  await page.getByRole("switch", { name: "É conta fixa" }).click();
  await expect(page.getByText(`Conta: ${COMPRA}`)).toBeVisible();
  await expect(page.getByText("Não soma de novo no quanto depositar: já está na fatura.")).toBeVisible();
  expect(
    consultaSql(
      "pronta",
      `SELECT payment_method AS m, due_day AS d, remind_3_days AS r FROM fixed_bills WHERE name = ${q(COMPRA)}`,
    ),
  ).toEqual([{ m: "cartao", d: null, r: 0 }]);

  // O selo na lista dos pagamentos.
  await page.goto("/contas/pagamentos");
  await expect(page.getByText("Conta fixa", { exact: true })).toBeVisible();

  // Trocar abre a escolha com "Nova conta fixa" e as contas ativas.
  await page.goto("/compras/e2e-cf-boleto");
  await page.getByRole("button", { name: "Trocar" }).click();
  await expect(page.getByRole("radio", { name: "Nova conta fixa" })).toBeVisible();
  await expect(page.getByRole("radio", { name: COMPRA })).toBeVisible();
  await page.getByRole("button", { name: "Cancelar" }).click();

  // Desligar: confirmação dentro da tela. "Só este pagamento" tira só ele, e a ocorrência volta a pendente.
  const desliga = page.getByRole("switch", { name: "É conta fixa" });
  await desliga.click();
  await expect(page.getByText(`${BOLETO} deixa de ser conta fixa?`)).toBeVisible();
  await expect(
    page.getByText("Sai de Contas do mês e da previsão, e as próximas não entram mais."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Só este pagamento" }).click();
  await expect(desliga).toHaveAttribute("aria-checked", "false");
  expect(ligadaDe("e2e-cf-boleto")).toBeNull();
  expect(
    consultaSql(
      "pronta",
      `SELECT status FROM fixed_bill_occurrences WHERE fixed_bill_id = ${q(String(conta?.id))} AND cycle_key = ${q(ciclo().key)}`,
    ),
  ).toEqual([{ status: "pendente" }]);

  // Liga de novo e "Deixar de ser": a conta fica arquivada e sem transações.
  await desliga.click();
  await expect(page.getByText(`Conta: ${BOLETO}`)).toBeVisible();
  await desliga.click();
  await page.getByRole("button", { name: "Deixar de ser" }).click();
  await expect(desliga).toHaveAttribute("aria-checked", "false");
  expect(ligadaDe("e2e-cf-boleto")).toBeNull();
  expect(
    consultaSql(
      "pronta",
      `SELECT archived_at IS NOT NULL AS arquivada FROM fixed_bills WHERE name = ${q(BOLETO)}`,
    ),
  ).toEqual([{ arquivada: 1 }]);
});

test("Contas do mês com um nome comprido: o nome encurta, e a tela não passa da largura (TASK-0224)", async ({
  page,
}) => {
  const nome = "[TEST] Pix enviado para uma pessoa com o nome bem comprido CF";
  executaSql(
    "pronta",
    [
      `INSERT INTO fixed_bills (id, household_id, name, amount_cents, due_day, payment_method, source, spend_type) VALUES ('e2e-cf-comprida', ${q(LAR)}, ${q(nome)}, 12000, 20, 'pix', 'manual', 'fixos')`,
      `INSERT INTO fixed_bill_occurrences (id, fixed_bill_id, cycle_key, due_on, expected_cents, status) VALUES ('e2e-cf-comprida-oc', 'e2e-cf-comprida', ${q(ciclo().key)}, ${q(ciclo().endsOn)}, 12000, 'pendente')`,
    ].join("; "),
  );
  await page.goto("/contas");
  await expect(page.getByRole("button", { name: new RegExp("nome bem comprido CF") })).toBeVisible();
  const sobra = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(sobra).toBeLessThanOrEqual(0);
});

test("criar à mão: erro de nome sem enviar nada, categoria escolhida com o rascunho preservado, e salvar", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto("/contas/nova");
  await expect(page.getByRole("heading", { level: 1, name: "Nova conta fixa" })).toBeVisible();
  await expect(
    page.getByText("Entra em Contas do mês todo ciclo e soma no quanto depositar até ser paga."),
  ).toBeVisible();
  await expect(page.getByText("Todo dia 10")).toBeVisible();
  await semRolagemHorizontal(page);

  // Validação: nome vazio, e nada é gravado.
  await page.getByRole("button", { name: "Salvar conta fixa" }).click();
  await expect(page.getByText("Dê um nome para a conta.")).toBeVisible();
  await expect(page.getByText("Informe o valor.")).toBeVisible();
  expect(contasDoTeste()).toEqual([]);

  // Preenche, escolhe a categoria (o seletor leva e traz) e o rascunho continua.
  await page.getByLabel("Nome").fill("[TEST] Vivo CF");
  await page.getByLabel("Valor estimado").fill("129,90");
  await page.getByRole("button", { name: "Aumentar dia" }).click();
  await expect(page.getByText("Todo dia 11")).toBeVisible();
  await page.getByRole("button", { name: /Categoria/ }).click();
  await expect.poll(() => new URL(page.url()).pathname).toBe("/categorias/escolher");
  expect(new URL(page.url()).searchParams.get("voltar")).toBe("/contas/nova");
  await page
    .getByRole("radio", { name: new RegExp(NOME_DA_CATEGORIA.replace("[", "\\[").replace("]", "\\]")) })
    .click();
  await page.getByRole("button", { name: "Salvar categoria" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Nova conta fixa" })).toBeVisible();
  await expect(page.getByLabel("Nome")).toHaveValue("[TEST] Vivo CF");
  await expect(page.getByLabel("Valor estimado")).toHaveValue("129,90");
  await expect(page.getByText(NOME_DA_CATEGORIA, { exact: true })).toBeVisible();
  // O tipo passou a ser o padrão da categoria (Conforto).
  await expect(page.getByRole("radio", { name: "Conforto" })).toHaveAttribute("aria-checked", "true");

  await page.getByRole("button", { name: "Salvar conta fixa" }).click();
  await expect.poll(() => new URL(page.url()).pathname).toBe("/contas");
  expect(contasDoTeste()).toMatchObject([
    {
      name: "[TEST] Vivo CF",
      amount_cents: 12990,
      due_day: 11,
      payment_method: "boleto",
      category_id: CATEGORIA,
      spend_type: "conforto",
    },
  ]);
  // O rascunho foi apagado.
  await page.goto("/contas/nova");
  await expect(page.getByLabel("Nome")).toHaveValue("");
});

test("cartão esconde o vencimento e o aviso; editar e arquivar com a confirmação dentro da tela", async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto("/contas/nova");
  await page.getByRole("radio", { name: "Cartão" }).click();
  await expect(page.getByText("A compra entra na fatura do cartão.")).toBeVisible();
  await expect(page.getByText("Avisar 3 dias antes")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Aumentar dia" })).toHaveCount(0);
  await expect(
    page.getByText("Entra em Contas do mês, mas não soma no quanto depositar: já está na fatura."),
  ).toBeVisible();
  await page.getByRole("radio", { name: "Boleto" }).click();
  await expect(page.getByText("Avisar 3 dias antes")).toBeVisible();

  // Uma conta já salva abre para editar.
  await page.getByLabel("Nome").fill("[TEST] Luz CF");
  await page.getByLabel("Valor estimado").fill("200");
  await page.getByRole("button", { name: "Salvar conta fixa" }).click();
  await expect.poll(() => new URL(page.url()).pathname).toBe("/contas");
  const [luz] = contasDoTeste();
  await page.goto(`/contas/${luz?.id}`);
  await expect(page.getByRole("heading", { level: 1, name: "Editar conta fixa" })).toBeVisible();
  await expect(page.getByLabel("Valor estimado")).toHaveValue("200,00");
  await page.getByLabel("Nome").fill("[TEST] Luz CF 2");
  await page.getByRole("button", { name: "Salvar alterações" }).click();
  await expect.poll(() => new URL(page.url()).pathname).toBe("/contas");
  expect(contasDoTeste()).toMatchObject([{ name: "[TEST] Luz CF 2" }]);

  // Arquivar: confirmação dentro da tela, nunca confirm().
  await page.goto(`/contas/${luz?.id}`);
  await page.getByRole("button", { name: "Arquivar conta fixa" }).click();
  await expect(page.getByText("Arquivar [TEST] Luz CF 2?")).toBeVisible();
  await expect(page.getByText("Ela sai das próximas Contas do mês; o histórico continua.")).toBeVisible();
  await page.getByRole("button", { name: "Arquivar", exact: true }).click();
  await expect.poll(() => new URL(page.url()).pathname).toBe("/contas");
  expect(
    consultaSql(
      "pronta",
      `SELECT archived_at IS NOT NULL AS a FROM fixed_bills WHERE name = ${q("[TEST] Luz CF 2")}`,
    ),
  ).toEqual([{ a: 1 }]);
  // Conta arquivada não abre mais.
  await page.goto(`/contas/${luz?.id}`);
  await expect(page.getByText("Esta conta não existe mais.")).toBeVisible();
});
