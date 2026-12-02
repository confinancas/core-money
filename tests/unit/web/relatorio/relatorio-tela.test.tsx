import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RelatorioDoCiclo } from "../../../../src/shared/api/reports";
import { HideValuesProvider } from "../../../../src/web/components/ui/hide-values";
import { ApiError } from "../../../../src/web/lib/api";
import { Relatorio } from "../../../../src/web/screens/Relatorio";

// Tela Relatório (TASK-1001) com a leitura trocada por dados [TEST]: blocos, setas entre ciclos e estados vazio e erro.

const dados = vi.hoisted(() => ({
  resposta: null as unknown,
  vazio: false,
  falha: false,
  soComChave: false,
}));

vi.mock("../../../../src/web/api/reports", () => ({
  fetchRelatorio: async (chave?: string) => {
    if (dados.soComChave && chave !== undefined)
      throw new ApiError(404, "ciclo_indisponivel", "Relatório indisponível para este ciclo.");
    if (dados.vazio) throw new ApiError(404, "ciclo_indisponivel", "Relatório indisponível para este ciclo.");
    if (dados.falha) throw new Error("falhou");
    return dados.resposta;
  },
}));
vi.mock("../../../../src/web/lib/api", async (original) => ({
  ...(await original<typeof import("../../../../src/web/lib/api")>()),
  apiFetch: async () => ({ cycle: { endsOn: "2026-11-10" } }),
}));
vi.mock("../../../../src/web/app/useBreakpoint", () => ({ useBreakpoint: () => "celular" }));

const relatorio: RelatorioDoCiclo = {
  cycle: { key: "2026-09", startsOn: "2026-09-11", endsOn: "2026-10-10" },
  prevCycleKey: null,
  nextCycleKey: "2026-10",
  totals: { incomeCents: 1656870, spentCents: 1140000, savedCents: 516870, keptUsdCents: null },
  spendTypes: [
    { type: "fixos", planPct: 35, amountCents: 646000, realizedPct: 39 },
    { type: "conforto", planPct: 5, amountCents: 199000, realizedPct: 12 },
    { type: "educacao", planPct: 5, amountCents: 83000, realizedPct: 5 },
    { type: "extras", planPct: 5, amountCents: 41000, realizedPct: 2.5 },
    { type: "metas", planPct: 10, amountCents: 100000, realizedPct: 6 },
    { type: "prazeres", planPct: 10, amountCents: 71000, realizedPct: 4.3 },
    { type: "investimentos", planPct: 25, amountCents: 516870, realizedPct: 31.2 },
  ],
  fixedBills: null,
  channels: { cardCents: 920000, pixCents: 220000, cardPct: 81, pixPct: 19, pixCount: 21 },
  topPix: [
    {
      id: "t5",
      name: "Mercado do bairro",
      localDate: "2026-09-25",
      categoryName: "Mercado",
      amountCents: -21000,
      cardWouldAccept: true,
    },
  ],
  categories: [],
  cardsYear: { months: ["2026-08", "2026-09"], maxCents: 0, cards: [] },
  toReviewCount: 1,
  aiSummary: null,
};

function Rota() {
  const { pathname } = useLocation();
  return <p data-testid="rota">{pathname}</p>;
}

const montar = (inicial = "/relatorio") =>
  render(
    <HideValuesProvider>
      <MemoryRouter initialEntries={[inicial]}>
        <Routes>
          <Route path="/relatorio/:cycleKey?" element={<Relatorio />} />
          <Route path="*" element={<Rota />} />
        </Routes>
      </MemoryRouter>
    </HideValuesProvider>,
  );

afterEach(() => {
  cleanup();
  dados.vazio = false;
  dados.falha = false;
  dados.soComChave = false;
});

describe("tela Relatório", () => {
  it("mostra os blocos e navega pelas setas e links", async () => {
    dados.resposta = relatorio;
    montar();
    expect(await screen.findByText("Setembro")).toBeTruthy();
    expect(screen.getByText("11/09 – 10/10 · fechado em 10/10")).toBeTruthy();
    expect(screen.getByText("Plano 35% · realizado 39%")).toBeTruthy();
    expect(screen.getByText("▲ 4 pts")).toBeTruthy();
    expect(screen.getByText("Ver todos os 21 Pix")).toBeTruthy();
    expect(screen.getByText("1 transação para revisar")).toBeTruthy();
    expect((screen.getByLabelText("Mês anterior") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByLabelText("Próximo mês") as HTMLButtonElement).disabled).toBe(false);

    await userEvent.click(screen.getByText("Ver todos os 21 Pix"));
    await waitFor(() => expect(screen.getByTestId("rota").textContent).toBe("/pix-do-mes/2026-09"));
  });

  it("com aiSummary mostra o resumo e a análise, com valores sensíveis; sem ele, somem", async () => {
    dados.resposta = {
      ...relatorio,
      aiSummary: {
        text: "Vocês guardaram 31%: 5.168,70.",
        typesText: "Custos fixos 4 pontos acima, 6.460,00.",
      },
    };
    const { container } = montar();
    expect(await screen.findByText("Resumo do mês")).toBeTruthy();
    expect(container.textContent).toContain("Custos fixos 4 pontos acima");
    expect(container.querySelectorAll("[data-v]").length).toBeGreaterThanOrEqual(2);
    cleanup();
    dados.resposta = relatorio;
    montar();
    await screen.findByText("1 transação para revisar");
    expect(screen.queryByText("Resumo do mês")).toBeNull();
  });

  it("estado vazio com a data de fechamento do ciclo atual", async () => {
    dados.vazio = true;
    montar();
    expect(
      await screen.findByText("O primeiro relatório aparece quando o ciclo atual fechar, em 10/11."),
    ).toBeTruthy();
  });

  it("erro com tentar de novo", async () => {
    dados.falha = true;
    montar();
    expect(await screen.findByText("Não deu para carregar o relatório.")).toBeTruthy();
    expect(screen.getByText("Tentar de novo")).toBeTruthy();
  });

  it("chave inválida na URL volta para /relatorio, o último fechado", async () => {
    dados.resposta = relatorio;
    dados.soComChave = true;
    render(
      <HideValuesProvider>
        <MemoryRouter initialEntries={["/relatorio/2026-99"]}>
          <Routes>
            <Route
              path="/relatorio/:cycleKey?"
              element={
                <>
                  <Relatorio />
                  <Rota />
                </>
              }
            />
          </Routes>
        </MemoryRouter>
      </HideValuesProvider>,
    );
    expect(await screen.findByText("Setembro")).toBeTruthy();
    expect(screen.getByTestId("rota").textContent).toBe("/relatorio");
  });
});
