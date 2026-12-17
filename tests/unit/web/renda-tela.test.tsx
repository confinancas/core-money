import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RendaDoCiclo, RendaDoCicloResposta } from "../../../src/shared/income";
import type { EntradasDoCiclo } from "../../../src/shared/income-entries";
import { HideValuesProvider } from "../../../src/web/components/ui/hide-values";
import { Renda } from "../../../src/web/screens/renda/Renda";

// Tela Renda (TASK-0904, rodada 2): os dois 409 `ja_confirmada`, o estado de erro com "Tentar de novo" e o reembolso
// riscado. O servidor é um `fetch` falso, que responde pelo método e pelo caminho; nada fala com a rede.

const renda = (extras: Partial<RendaDoCiclo>): RendaDoCiclo => ({
  id: "f1",
  name: "[TEST] Renda",
  currency: "BRL",
  amountCents: 300_000,
  usualDay: 5,
  arrival: "manual",
  statementText: null,
  keptUsdIsInvestment: false,
  received: false,
  expectedBrlCents: 300_000,
  broughtCents: 0,
  keptCents: 0,
  paidCents: 0,
  fx: null,
  fxPending: false,
  receipts: [],
  ...extras,
});

const ciclo = (fixedIncomes: RendaDoCiclo[]): RendaDoCicloResposta => ({
  cycleKey: "2026-10",
  startsOn: "2026-10-11",
  endsOn: "2026-11-10",
  totalCents: 0,
  brazilSalariesCents: 0,
  variableCents: 12_000,
  keptUsdInvestedCents: 0,
  paidFromUsdCents: 0,
  fixedIncomes,
});

const entrada = (id: string, valor: number, hidden: boolean) => ({
  transactionId: id,
  movement: "pix_recebido",
  localDate: "2026-10-20",
  amountCents: valor,
  customName: null,
  counterpartyName: `[TEST] ${id}`,
  originalDescription: `[TEST] ${id}`,
  institutionName: "[TEST] Banco",
  incomeSubtype: "venda",
  hidden,
});

const entradas = (extras: Partial<EntradasDoCiclo> = {}): EntradasDoCiclo => ({
  cycleKey: "2026-10",
  pending: { count: 0, first: null },
  variable: [],
  reimbursements: [],
  ...extras,
});

const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } });

type Servidor = { rendas: () => Response; entradas: () => Response; post?: () => Response };

function falso(servidor: Servidor) {
  const chamadas: string[] = [];
  const fetchFalso = vi.fn(async (entrada: RequestInfo | URL, init?: RequestInit) => {
    const caminho = String(entrada);
    const metodo = init?.method ?? "GET";
    chamadas.push(`${metodo} ${caminho}`);
    const semCiclo = caminho.replace("?cycleKey=2026-09", "");
    if (metodo === "GET" && semCiclo === "/api/cycle/income") return servidor.rendas();
    if (metodo === "GET" && semCiclo === "/api/cycle/income/entries") return servidor.entradas();
    if (metodo === "POST" && caminho.endsWith("/receipts") && servidor.post) return servidor.post();
    throw new Error(`chamada inesperada: ${metodo} ${caminho}`);
  });
  vi.stubGlobal("fetch", fetchFalso);
  return chamadas;
}

const conta = (chamadas: string[], alvo: string) => chamadas.filter((c) => c === alvo).length;

function montar() {
  return render(
    <HideValuesProvider>
      <MemoryRouter>
        <Renda />
      </MemoryRouter>
    </HideValuesProvider>,
  );
}

const JA_CONFIRMADA = json({ error: "ja_confirmada", message: "Já confirmada." }, 409);

beforeEach(() => {
  vi.unstubAllGlobals();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("tela Renda", () => {
  it("409 ja_confirmada em Confirmar que caiu: avisa e lê as duas leituras de novo", async () => {
    const chamadas = falso({
      rendas: () => json(ciclo([renda({})])),
      entradas: () => json(entradas()),
      post: () => JA_CONFIRMADA.clone(),
    });
    montar();
    await userEvent.click(await screen.findByRole("button", { name: "Confirmar que caiu" }));
    await userEvent.click(screen.getByRole("button", { name: /^Confirmar$/ }));

    expect((await screen.findByRole("status")).textContent).toBe("Outra pessoa já confirmou este ciclo.");
    await waitFor(() => expect(conta(chamadas, "GET /api/cycle/income")).toBe(2));
    expect(conta(chamadas, "GET /api/cycle/income/entries")).toBe(2);
    // O formulário fechou: a tela volta ao botão.
    expect(screen.queryByLabelText("Quando caiu")).toBeNull();
    expect(screen.getByRole("button", { name: "Confirmar que caiu" })).toBeTruthy();
  });

  it("o cartão mostra a base do limite, a média de 12 e o aviso; a seta abre o ciclo anterior (TASK-0219)", async () => {
    const limit = { basis: "ultimo", baseCents: 410_000, average12Cents: 390_000, aboveUsual: true } as const;
    const chamadas = falso({
      rendas: () =>
        json({ ...ciclo([renda({ received: true, limit })]), prevCycleKey: "2026-09", nextCycleKey: null }),
      entradas: () => json(entradas()),
    });
    montar();
    expect(await screen.findByText("No limite deste ciclo · último mês")).toBeTruthy();
    expect(screen.getByRole("img", { name: "4.100,00" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "3.900,00" })).toBeTruthy();
    expect(screen.getByText(/Veio bem acima do normal/)).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Próximo ciclo" }).disabled).toBe(true);

    await userEvent.click(screen.getByRole("button", { name: "Ciclo anterior" }));
    await waitFor(() => expect(conta(chamadas, "GET /api/cycle/income?cycleKey=2026-09")).toBe(1));
    expect(conta(chamadas, "GET /api/cycle/income/entries?cycleKey=2026-09")).toBe(1);
  });

  it("409 ja_confirmada em Ficou tudo em dólar: avisa e lê as duas leituras de novo", async () => {
    const dolar = renda({
      currency: "USD",
      arrival: "partes",
      keptUsdIsInvestment: true,
      amountCents: 200_000,
      expectedBrlCents: null,
    });
    const chamadas = falso({
      rendas: () => json(ciclo([dolar])),
      entradas: () => json(entradas()),
      post: () => JA_CONFIRMADA.clone(),
    });
    montar();
    await userEvent.click(await screen.findByRole("button", { name: "Ficou tudo em dólar" }));
    await userEvent.click(screen.getByRole("button", { name: /^Confirmar$/ }));

    expect((await screen.findByRole("status")).textContent).toBe("Outra pessoa já confirmou este ciclo.");
    await waitFor(() => expect(conta(chamadas, "GET /api/cycle/income")).toBe(2));
    expect(conta(chamadas, "GET /api/cycle/income/entries")).toBe(2);
  });

  it("erro em uma das leituras: mostra o estado de erro, e Tentar de novo refaz as duas", async () => {
    let falha = true;
    const chamadas = falso({
      rendas: () =>
        falha ? json({ error: "erro_interno", message: "Falhou." }, 500) : json(ciclo([renda({})])),
      entradas: () => json(entradas()),
    });
    montar();
    expect(await screen.findByText("Não deu para carregar a renda.")).toBeTruthy();
    expect(conta(chamadas, "GET /api/cycle/income")).toBe(1);
    expect(conta(chamadas, "GET /api/cycle/income/entries")).toBe(1);

    falha = false;
    await userEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByRole("button", { name: "Confirmar que caiu" })).toBeTruthy();
    expect(conta(chamadas, "GET /api/cycle/income")).toBe(2);
    expect(conta(chamadas, "GET /api/cycle/income/entries")).toBe(2);
    expect(screen.queryByText("Não deu para carregar a renda.")).toBeNull();
  });

  it("o reembolso aparece com o valor riscado; a renda variável, não", async () => {
    falso({
      rendas: () => json(ciclo([])),
      entradas: () =>
        json(
          entradas({
            variable: [entrada("venda", 12_000, false)],
            reimbursements: [entrada("reembolso", 25_000, true)],
          }),
        ),
    });
    montar();
    const riscado = await screen.findByRole("img", { name: "250,00" });
    expect(riscado.className).toContain("line-through");
    expect(screen.getByText("Reembolso de terceiros · fora dos cálculos")).toBeTruthy();
    const normal = screen.getAllByRole("img", { name: "120,00" });
    expect(normal.some((valor) => valor.className.includes("line-through"))).toBe(false);
  });
});
