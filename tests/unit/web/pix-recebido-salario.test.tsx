import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HideValuesProvider } from "../../../src/web/components/ui/hide-values";
import { PixRecebido } from "../../../src/web/screens/pix-recebido/PixRecebido";

// Parte do salário (TASK-0219): a lista para escolher de qual salário é o depósito, e quanto dele é extra. O servidor é
// um `fetch` falso. Dados [TEST].

const SALARIO = { id: "f1", name: "[TEST] Salário 1", currency: "BRL" };
const DOLAR = { id: "f2", name: "[TEST] Internacional", currency: "USD" };

const json = (corpo: unknown) =>
  new Response(JSON.stringify(corpo), { status: 200, headers: { "content-type": "application/json" } });

function montar(fixedIncomes: unknown[]) {
  const puts: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_entrada: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === "POST") return json({ cycleKey: "2026-10", beforeCents: 0, afterCents: 600_000 });
      if (init?.method === "PUT") {
        puts.push(JSON.parse(String(init.body)));
        return json({ cycleIncomeCents: 600_000, rule: null, alsoResolved: [] });
      }
      return json({
        transaction: {
          id: "t1",
          movement: "outro",
          amountCents: 600_000,
          occurredAt: "2026-10-20T12:00:00.000Z",
          localDate: "2026-10-20",
          originalDescription: "[TEST] PAGTO SALARIO",
          counterpartyName: null,
          counterpartyDocMasked: null,
          counterpartyBank: null,
          pixKeyMasked: null,
          institutionName: "[TEST] Banco",
          connectionLabel: null,
          cycleKey: "2026-10",
          cycleStartsOn: "2026-10-11",
          cycleEndsOn: "2026-11-10",
        },
        classification: null,
        canRemember: true,
        rule: null,
        aiSuggestion: null,
        fixedIncomes,
        cycleIncomeCents: 0,
      });
    }),
  );
  render(
    <HideValuesProvider>
      <MemoryRouter initialEntries={["/pix-recebido/t1?opcao=salario"]}>
        <Routes>
          <Route path="/pix-recebido/:transactionId" element={<PixRecebido />} />
          <Route path="*" element={<p>saiu</p>} />
        </Routes>
      </MemoryRouter>
    </HideValuesProvider>,
  );
  return puts;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("parte do salário", () => {
  it("com mais de um salário, só salva depois de escolher na lista; o extra vai junto, em centavos", async () => {
    const puts = montar([SALARIO, DOLAR]);
    const lista = await screen.findByLabelText<HTMLSelectElement>("Qual salário");
    expect([...lista.options].map((opcao) => opcao.text)).toEqual([
      "Escolha o salário",
      "[TEST] Salário 1",
      "[TEST] Internacional (dólar)",
    ]);
    const salvar = screen.getByRole<HTMLButtonElement>("button", { name: "Salvar classificação" });
    expect(salvar.disabled).toBe(true);

    await userEvent.selectOptions(lista, "f2");
    const extra = screen.getByLabelText("Quanto disso é 13º, PLR ou outro extra?");
    await userEvent.type(extra, "6.000,00");
    expect(screen.getByText("O extra precisa ser menor que o valor que entrou.")).toBeTruthy();
    expect(salvar.disabled).toBe(true);

    await userEvent.clear(extra);
    await userEvent.type(extra, "1.500,00");
    expect(screen.getByText(/Vale como salário:/).textContent).toContain("4.500,00");
    await userEvent.click(salvar);
    await waitFor(() =>
      expect(puts).toEqual([{ option: "salario", fixedIncomeId: "f2", extraCents: 150_000, remember: true }]),
    );
  });

  it("com um salário só, ele já vem escolhido; o lembrar é pelo texto do extrato", async () => {
    montar([SALARIO]);
    expect((await screen.findByLabelText<HTMLSelectElement>("Qual salário")).value).toBe("f1");
    expect(screen.getByRole("heading", { name: "Entrada recebida" })).toBeTruthy();
    expect(
      screen.getByRole("switch", { name: "Lembrar para as próximas entradas “[TEST] PAGTO SALARIO”" }),
    ).toBeTruthy();
  });
});
