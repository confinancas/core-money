import { expect, type Page, test } from "@playwright/test";
import { executaSql } from "./helpers/db";
import { LAR_DA_INSTALACAO_PRONTA, semeiaSessaoDaInstalacaoPronta, signUpAndSignIn } from "./helpers/sessao";
import { semearInstalacaoPronta } from "./helpers/setup";

// Despesa lançada à mão (TASK-0223): do cartão da renda em dólar ao lançamento, à lista de gastos, ao detalhe e ao
// apagar. Dados [TEST], com `e2e-despesa-` no id. A spec apaga só o que é dela.

const LAR = LAR_DA_INSTALACAO_PRONTA;

const LIMPA = [
  `DELETE FROM transactions WHERE bank_item_id = 'manual:${LAR}'`,
  `DELETE FROM accounts WHERE id = 'manual:${LAR}'`,
  `DELETE FROM bank_items WHERE id = 'manual:${LAR}'`,
  `DELETE FROM pluggy_connections WHERE id = 'manual:${LAR}'`,
  "DELETE FROM fixed_income_receipts WHERE id LIKE 'e2e-despesa-%'",
  "DELETE FROM fixed_incomes WHERE id LIKE 'e2e-despesa-%'",
];

const valor = (page: Page, texto: string) => page.getByRole("img", { name: texto, exact: true });

test.describe("Despesa lançada à mão", () => {
  test.setTimeout(120_000);

  test.beforeAll(() => {
    semearInstalacaoPronta();
    semeiaSessaoDaInstalacaoPronta();
  });

  test.afterAll(() => {
    executaSql("pronta", LIMPA.join("; "));
  });

  test("imposto pago direto do salário em dólar: sai do que ficou, entra nos gastos, e dá para apagar", async ({
    page,
  }) => {
    await signUpAndSignIn(page);
    const ciclo = (await (await page.request.get("/api/cycle/income")).json()) as {
      cycleKey: string;
      startsOn: string;
    };
    executaSql(
      "pronta",
      [
        ...LIMPA,
        `INSERT INTO fixed_incomes (id, household_id, name, currency, amount_cents, usual_day, arrival, kept_usd_is_investment) VALUES ('e2e-despesa-renda', '${LAR}', '[TEST] Salário em dólar', 'USD', 200000, 5, 'partes', 1)`,
        `INSERT INTO fixed_income_receipts (id, fixed_income_id, cycle_key, amount_cents, received_on, fx_rate, fx_date, confirmed_by) VALUES ('e2e-despesa-recibo', 'e2e-despesa-renda', '${ciclo.cycleKey}', 400000, '${ciclo.startsOn}', 55000, '${ciclo.startsOn}', 'pessoa')`,
      ].join("; "),
    );

    await page.goto("/renda");
    await expect(page.getByText("Ficou em dólar")).toBeVisible();
    await expect(valor(page, "7.000,00").first()).toBeVisible();
    await page.getByRole("link", { name: "Lançar imposto ou despesa paga direto dele" }).click();

    await page.getByLabel("O que foi").fill("[TEST] Imposto da empresa");
    await page.getByLabel("Valor em reais").fill("3.000,00");
    await page.getByLabel("Categoria").first().selectOption({ label: "Impostos" });
    await expect(page.getByLabel("De onde saiu o dinheiro")).toHaveValue("e2e-despesa-renda");
    await page.getByRole("button", { name: "Salvar" }).click();

    const linha = page.getByRole("link", { name: /\[TEST\] Imposto da empresa/ });
    await expect(linha).toBeVisible();
    await expect(page.getByRole("button", { name: "Salvar" })).toHaveCount(0);

    await page.goto("/renda");
    await expect(page.getByText("Despesas pagas direto dele")).toBeVisible();
    await expect(valor(page, "4.000,00").first()).toBeVisible();

    await page.goto("/gastos/atual");
    await linha.click();
    await expect(page.getByText("Paga direto do salário")).toBeVisible();
    await page.getByRole("button", { name: "Apagar despesa" }).click();
    await page.getByRole("button", { name: "Apagar", exact: true }).click();
    await expect(page.getByRole("button", { name: "Lançar despesa" })).toBeVisible();
    await expect(linha).toHaveCount(0);
  });
});
