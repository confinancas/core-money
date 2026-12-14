import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it } from "vitest";
import type { RelatorioDoCiclo } from "../../../../src/shared/api/reports";
import { HideValuesProvider } from "../../../../src/web/components/ui/hide-values";
import { SpendTypesCard } from "../../../../src/web/screens/relatorio/SpendTypesCard";

// Entradas da tela Gastos (TASK-0217): cada tipo do relatório abre a tela filtrada; Investimentos não tem lista.

const tipos: RelatorioDoCiclo["spendTypes"] = [
  { type: "prazeres", planPct: 10, amountCents: 5000, realizedPct: 12 },
  { type: "educacao", planPct: 5, amountCents: 1000, realizedPct: 3 },
  { type: "investimentos", planPct: 20, amountCents: 9000, realizedPct: 22 },
];

afterEach(cleanup);

describe("SpendTypesCard", () => {
  it("cada tipo leva aos gastos do ciclo filtrados por ele, menos Investimentos", () => {
    render(
      <HideValuesProvider>
        <MemoryRouter>
          <SpendTypesCard tipos={tipos} cycleKey="2026-09" />
        </MemoryRouter>
      </HideValuesProvider>,
    );
    expect(screen.getByRole("link", { name: "Ver os gastos de Prazeres" })).toHaveAttribute(
      "href",
      "/gastos/2026-09?tipo=prazeres",
    );
    expect(screen.getByRole("link", { name: "Ver os gastos de Educação" })).toHaveAttribute(
      "href",
      "/gastos/2026-09?tipo=educacao",
    );
    expect(screen.queryByRole("link", { name: /Investimentos/ })).toBeNull();
  });
});
