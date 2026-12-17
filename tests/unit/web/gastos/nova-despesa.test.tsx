// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../../../src/web/lib/api";
import { NovaDespesa } from "../../../../src/web/screens/gastos/NovaDespesa";

// Lançar despesa (TASK-0223): o que vai ao servidor e os erros que voltam dele.

const falso = vi.hoisted(() => ({ rendas: [] as unknown[], lancar: vi.fn() }));
vi.mock("../../../../src/web/api/categories", () => ({
  fetchCategories: async () => [
    { id: "c1", name: "Impostos", parentId: null },
    { id: "c2", name: "Saúde", parentId: null },
    { id: "c3", name: "Farmácia", parentId: "c2" },
  ],
}));
vi.mock("../../../../src/web/api/fixed-incomes", () => ({
  fetchFixedIncomes: async () => ({ fixedIncomes: falso.rendas }),
}));
vi.mock("../../../../src/web/api/transactions", () => ({ lancarDespesa: falso.lancar }));

const DOLAR = { id: "f1", name: "[TEST] Dólar", currency: "USD" };
const REAL = { id: "f2", name: "[TEST] CLT", currency: "BRL" };

beforeEach(() => {
  falso.rendas = [DOLAR, REAL];
  falso.lancar.mockReset().mockResolvedValue({ id: "t1", cycleKey: "2026-10" });
});
afterEach(cleanup);

function abrir(rendaInicial: string | null = null) {
  const aoSalvar = vi.fn();
  render(
    <NovaDespesa hoje="2026-11-10" rendaInicial={rendaInicial} aoSalvar={aoSalvar} aoCancelar={vi.fn()} />,
  );
  return aoSalvar;
}

async function preencher() {
  fireEvent.change(await screen.findByLabelText("O que foi"), { target: { value: "[TEST] Imposto" } });
  fireEvent.change(screen.getByLabelText("Valor em reais"), { target: { value: "7.500,25" } });
  fireEvent.change(screen.getByLabelText("Categoria"), { target: { value: "c1" } });
}

describe("NovaDespesa", () => {
  it("manda centavos, o dia de hoje por padrão e nenhuma renda, e avisa o ciclo em que caiu", async () => {
    const aoSalvar = abrir();
    await preencher();
    expect(screen.getByText("Conta no limite do mês.")).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Saúde › Farmácia" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /CLT/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(aoSalvar).toHaveBeenCalledWith("2026-10"));
    expect(falso.lancar).toHaveBeenCalledWith({
      description: "[TEST] Imposto",
      amountCents: 750_025,
      date: "2026-11-10",
      categoryId: "c1",
      fixedIncomeId: null,
    });
  });

  it("vinda do cartão da renda em dólar, já sai dela; sem renda em dólar, a pergunta nem aparece", async () => {
    abrir("f1");
    await preencher();
    expect(screen.getByLabelText("De onde saiu o dinheiro")).toHaveValue("f1");
    expect(screen.getByText(/não conta no limite do mês/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    await waitFor(() => expect(falso.lancar.mock.calls[0]?.[0]).toMatchObject({ fixedIncomeId: "f1" }));
    cleanup();
    falso.rendas = [REAL];
    abrir();
    await screen.findByLabelText("O que foi");
    expect(screen.queryByLabelText("De onde saiu o dinheiro")).toBeNull();
  });

  it("valor vazio não vai ao servidor; o erro do servidor aparece no campo dele", async () => {
    abrir();
    fireEvent.click(await screen.findByRole("button", { name: "Salvar" }));
    expect(await screen.findByText("Informe quanto foi.")).toBeInTheDocument();
    expect(falso.lancar).not.toHaveBeenCalled();
    falso.lancar.mockRejectedValue(
      new ApiError(422, "validacao", "x", { categoryId: "Escolha a categoria." }),
    );
    await preencher();
    fireEvent.click(screen.getByRole("button", { name: "Salvar" }));
    expect(await screen.findByText("Escolha a categoria.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Salvar" })).toBeEnabled();
  });
});
