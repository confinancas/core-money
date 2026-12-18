import { expect, type Page, test } from "@playwright/test";
import { executaSql } from "./helpers/db";
import { LAR_DA_INSTALACAO_PRONTA, semeiaSessaoDaInstalacaoPronta, signUpAndSignIn } from "./helpers/sessao";
import { semearInstalacaoPronta } from "./helpers/setup";

// Saldo em conta (TASK-0225) nas três larguras, contra o Worker real da instalação pronta. Dados [TEST] com o prefixo
// e2e-sd-: uma conexão, dois bancos, uma corrente no negativo e outra com sobra que cobre o negativo.

const LAR = LAR_DA_INSTALACAO_PRONTA;
const q = (valor: string | number): string =>
  typeof valor === "number" ? String(valor) : `'${valor.replace(/'/g, "''")}'`;

function preparaSaldos(): void {
  const agora = new Date().toISOString();
  executaSql(
    "pronta",
    [
      `DELETE FROM accounts WHERE id LIKE 'e2e-sd-%'`,
      `INSERT OR IGNORE INTO pluggy_connections (id, household_id, label, created_at) VALUES ('e2e-sd-conexao', ${q(LAR)}, '[TEST] Conexão E2E SD', ${q(agora)})`,
      `INSERT OR IGNORE INTO bank_items (id, connection_id, institution_name, institution_color, created_at) VALUES ('e2e-sd-neg', 'e2e-sd-conexao', '[TEST] Negativo SD', '#FF7A00', ${q(agora)})`,
      `INSERT OR IGNORE INTO bank_items (id, connection_id, institution_name, institution_color, created_at) VALUES ('e2e-sd-pos', 'e2e-sd-conexao', '[TEST] Positivo SD', '#CC092F', ${q(agora)})`,
      `INSERT INTO accounts (id, bank_item_id, kind, name, balance_cents, overdraft_used_cents, balance_at) VALUES ('e2e-sd-conta-neg', 'e2e-sd-neg', 'corrente', '[TEST] Corrente negativa', -82000, 0, ${q(agora)})`,
      `INSERT INTO accounts (id, bank_item_id, kind, name, balance_cents, overdraft_used_cents, balance_at) VALUES ('e2e-sd-conta-pos', 'e2e-sd-pos', 'corrente', '[TEST] Corrente com sobra', 5000000, 0, ${q(agora)})`,
    ].join("; "),
  );
}

test.beforeAll(() => {
  semearInstalacaoPronta();
  semeiaSessaoDaInstalacaoPronta();
});

test.beforeEach(async ({ page }) => {
  await signUpAndSignIn(page);
  preparaSaldos();
});

test.afterAll(() => {
  executaSql(
    "pronta",
    [
      `DELETE FROM accounts WHERE id LIKE 'e2e-sd-%'`,
      `DELETE FROM bank_items WHERE id LIKE 'e2e-sd-%'`,
      `DELETE FROM pluggy_connections WHERE id = 'e2e-sd-conexao'`,
    ].join("; "),
  );
});

async function semRolagemHorizontal(page: Page): Promise<void> {
  const sobra = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(sobra).toBeLessThanOrEqual(0);
}

test("Início mostra o saldo com o asterisco, e a tela das contas diz de onde transferir", async ({
  page,
}) => {
  await page.goto("/inicio");
  const saldo = page.getByRole("link", { name: /Saldo em conta/ });
  await expect(saldo).toBeVisible();
  await expect(saldo).toContainText("Dá para sair do cheque especial");
  await expect(saldo).toContainText("[TEST] Positivo SD → [TEST] Negativo SD");
  await semRolagemHorizontal(page);

  await saldo.click();
  await expect(page.getByRole("heading", { name: "Saldo em conta", level: 1 })).toBeVisible();
  const transferencia = page
    .getByRole("listitem")
    .filter({ hasText: "[TEST] Positivo SD → [TEST] Negativo SD" });
  await expect(transferencia.getByRole("img", { name: "820,00" })).toBeVisible();
  const negativa = page.getByRole("listitem").filter({ hasText: "[TEST] Conexão E2E SD" }).filter({
    hasText: "cheque especial",
  });
  await expect(negativa.getByRole("img", { name: "menos 820,00" })).toBeVisible();
  await semRolagemHorizontal(page);
});
