import { expect, test } from "@playwright/test";
import { executaSql } from "./helpers/db";
import { LAR_DA_INSTALACAO_PRONTA, semeiaSessaoDaInstalacaoPronta, signUpAndSignIn } from "./helpers/sessao";
import { semearInstalacaoPronta } from "./helpers/setup";

// Limite de gasto do ciclo em Configurações › Ciclo e orçamento (TASK-0803, cenário 11), contra o Worker real da
// instalação pronta. O calendário de teste: um ciclo anterior (a base) e um atual que contém hoje, com ou sem a fotografia.

const LAR = LAR_DA_INSTALACAO_PRONTA;
const COLUNAS =
  "household_id, key, starts_on, ends_on, prev_income_cents, spend_limit_cents, pct_fixed, pct_comfort, pct_education, pct_extras, pct_pleasures";

function semeiaCiclos(comFotografia: boolean): void {
  const atual = comFotografia
    ? "1656870, 1076966, 35, 10, 5, 5, 10"
    : "NULL, NULL, NULL, NULL, NULL, NULL, NULL";
  executaSql(
    "pronta",
    [
      `DELETE FROM cycles WHERE household_id = '${LAR}'`,
      `INSERT INTO cycles (${COLUNAS}) VALUES ('${LAR}', '1999-12', '1999-12-11', '2000-01-10', NULL, NULL, NULL, NULL, NULL, NULL, NULL)`,
      `INSERT INTO cycles (${COLUNAS}) VALUES ('${LAR}', '2000-01', '2000-01-11', '2999-12-31', ${atual})`,
    ].join("; "),
  );
}

test.beforeAll(() => {
  semearInstalacaoPronta();
  semeiaSessaoDaInstalacaoPronta();
});

test.beforeEach(async ({ page }) => {
  await signUpAndSignIn(page);
});

test.afterEach(() => {
  executaSql("pronta", `DELETE FROM cycles WHERE household_id = '${LAR}'`);
});

test("com a fotografia, a linha mostra a renda de dezembro e o valor, e leva aos tipos de gasto", async ({
  page,
}) => {
  semeiaCiclos(true);
  await page.goto("/configuracoes");
  const linha = page.getByRole("link", { name: /Limite de gasto do ciclo/ });
  await expect(linha).toContainText("Automática · 65% da renda de dezembro");
  await expect(linha).toContainText("10.769,66");
  await linha.click();
  await expect(page).toHaveURL(/\/configuracoes\/tipos-de-gasto$/);
});

test("sem a fotografia, a linha diz que entra no começo do ciclo e mostra o traço", async ({ page }) => {
  semeiaCiclos(false);
  await page.goto("/configuracoes");
  const linha = page.getByRole("link", { name: /Limite de gasto do ciclo/ });
  await expect(linha).toContainText("Automática · entra no começo do ciclo");
  await expect(linha).toContainText("—");
});
