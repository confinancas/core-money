import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PixDoMes as Pix } from "../../../../src/shared/api/reports";
import { HideValuesProvider } from "../../../../src/web/components/ui/hide-values";
import { ApiError } from "../../../../src/web/lib/api";
import { PixDoMes } from "../../../../src/web/screens/PixDoMes";

// Tela Pix do mês (TASK-1003) com a leitura trocada por dados [TEST].

const dados = vi.hoisted(() => ({ resposta: null as unknown, falha: false, vazio: false }));

vi.mock("../../../../src/web/api/reports", () => ({
  fetchPixDoMes: async () => {
    if (dados.vazio) throw new ApiError(404, "ciclo_indisponivel", "x");
    if (dados.falha) throw new Error("falhou");
    return dados.resposta;
  },
}));
vi.mock("../../../../src/web/app/useBreakpoint", () => ({ useBreakpoint: () => "celular" }));

const base: Pix = {
  cycle: { key: "2026-09", startsOn: "2026-09-11", endsOn: "2026-10-10", closed: true },
  totalCents: 22000,
  count: 2,
  cardWouldAcceptCents: 21000,
  hiddenCount: 1,
  items: [
    {
      id: "t5",
      name: "Mercado do bairro",
      localDate: "2026-09-25",
      categoryName: "Mercado",
      amountCents: -21000,
      cardWouldAccept: true,
      hidden: false,
    },
    {
      id: "t6",
      name: "[TEST] Terceiro",
      localDate: "2026-09-26",
      categoryName: null,
      amountCents: -18000,
      cardWouldAccept: false,
      hidden: true,
    },
    {
      id: "t7",
      name: "[TEST] Outro",
      localDate: "2026-09-27",
      categoryName: null,
      amountCents: -1000,
      cardWouldAccept: false,
      hidden: false,
    },
  ],
};

function Rota() {
  return <p data-testid="rota">{useLocation().pathname}</p>;
}

function abrir() {
  return render(
    <HideValuesProvider>
      <MemoryRouter initialEntries={["/pix-do-mes/2026-09"]}>
        <Routes>
          <Route path="/pix-do-mes/:cycleKey?" element={<PixDoMes />} />
          <Route path="*" element={<Rota />} />
        </Routes>
      </MemoryRouter>
    </HideValuesProvider>,
  );
}

afterEach(() => {
  cleanup();
  dados.falha = false;
  dados.vazio = false;
});

describe("tela Pix do mês", () => {
  it("mostra os totais, a lista com o oculto e o aviso de fora dos cálculos", async () => {
    dados.resposta = base;
    abrir();
    expect(await screen.findByText("Pix de setembro")).toBeTruthy();
    expect(screen.getByText("11/09 – 10/10")).toBeTruthy();
    expect(screen.getByText("Total em Pix · 2")).toBeTruthy();
    expect(screen.getByText("25/09 · Mercado · aceita cartão")).toBeTruthy();
    expect(screen.getByText("+1 fora dos cálculos")).toBeTruthy();
    expect(screen.getByText("Gasto de terceiros · fora dos cálculos")).toBeTruthy();
    expect(screen.getAllByRole("link", { name: /\[TEST\]|Mercado/ })).toHaveLength(3);
  });

  it("tocar numa linha, a oculta inclusive, abre o Pix", async () => {
    dados.resposta = base;
    abrir();
    await userEvent.click(await screen.findByRole("link", { name: /Terceiro/ }));
    await waitFor(() => expect(screen.getByTestId("rota").textContent).toBe("/pix/t6"));
  });

  it("sem Pix: estado vazio e sem o aviso", async () => {
    dados.resposta = { ...base, totalCents: 0, count: 0, cardWouldAcceptCents: 0, hiddenCount: 0, items: [] };
    abrir();
    expect(await screen.findByText("Nenhum Pix neste ciclo.")).toBeTruthy();
    expect(screen.queryByText(/fora dos cálculos/)).toBeNull();
  });

  it("ciclo atual: período termina em hoje", async () => {
    dados.resposta = {
      ...base,
      cycle: { key: "2026-10", startsOn: "2026-10-11", endsOn: "2026-11-10", closed: false },
    };
    abrir();
    expect(await screen.findByText("11/10 – hoje")).toBeTruthy();
  });

  it("erro mostra o aviso e tentar de novo recarrega", async () => {
    dados.falha = true;
    abrir();
    expect(await screen.findByText("Não deu para carregar os Pix.")).toBeTruthy();
    dados.falha = false;
    dados.resposta = base;
    await userEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    expect(await screen.findByText("Pix de setembro")).toBeTruthy();
  });
});
