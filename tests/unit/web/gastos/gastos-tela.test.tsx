import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Gastos as Resposta } from "../../../../src/shared/api/reports";
import { HideValuesProvider } from "../../../../src/web/components/ui/hide-values";
import { ApiError } from "../../../../src/web/lib/api";
import { Gastos } from "../../../../src/web/screens/Gastos";
import {
  buscaCom,
  detalheDoGasto,
  filtrosDaBusca,
  textoDoCorte,
} from "../../../../src/web/screens/gastos/view-model";

// Tela Gastos (TASK-0217) com a leitura trocada por dados [TEST]. O pedido guarda o ciclo e os filtros de cada leitura.

const dados = vi.hoisted(() => ({
  pedidos: [] as { ciclo: string; filtros: unknown }[],
  resposta: null as unknown,
}));

vi.mock("../../../../src/web/api/reports", () => ({
  fetchGastos: async (ciclo: string, filtros: unknown) => {
    dados.pedidos.push({ ciclo, filtros });
    if (dados.resposta === "vazio") throw new ApiError(404, "ciclo_indisponivel", "x");
    return dados.resposta;
  },
}));

const resposta: Resposta = {
  filters: { type: "prazeres", categoryId: null, cardId: null },
  cycle: { key: "2026-09", startsOn: "2026-09-11", endsOn: "2026-10-10", closed: true },
  prevCycleKey: "2026-08",
  nextCycleKey: "2026-10",
  totalCents: 4500,
  count: 2,
  year: { year: "2026", totalCents: 45_000 },
  items: [
    {
      id: "t1",
      name: "[TEST] Cinema",
      localDate: "2026-09-25",
      categoryName: "Lazer",
      spendType: "prazeres",
      channel: "[TEST] Banco final 1234",
      amountCents: -5000,
      detailPath: "/compras/t1",
    },
    {
      id: "t2",
      name: "[TEST] Estorno",
      localDate: "2026-09-20",
      categoryName: null,
      spendType: "prazeres",
      channel: "Pix · [TEST] Banco",
      amountCents: 500,
      detailPath: "/pix/t2",
    },
  ],
  options: {
    cards: [{ id: "k1", label: "[TEST] Banco final 1234" }],
    categories: [{ id: "c1", name: "Lazer", parentName: null }],
  },
};

function Rota() {
  const l = useLocation();
  return <p data-testid="rota">{`${l.pathname}${l.search}`}</p>;
}

function abrir(entrada: string, comResposta: unknown = resposta) {
  dados.resposta = comResposta;
  return render(
    <HideValuesProvider>
      <MemoryRouter initialEntries={[entrada]}>
        <Routes>
          <Route
            path="/gastos/:cycleKey?"
            element={
              <>
                <Gastos />
                <Rota />
              </>
            }
          />
          <Route path="*" element={<Rota />} />
        </Routes>
      </MemoryRouter>
    </HideValuesProvider>,
  );
}

afterEach(() => {
  cleanup();
  dados.pedidos = [];
});

describe("tela Gastos", () => {
  it("lê o ciclo e os filtros da URL, mostra o total e as linhas com data, categoria e canal", async () => {
    abrir("/gastos/2026-09?tipo=prazeres");
    expect(await screen.findByText("[TEST] Cinema")).toBeInTheDocument();
    expect(dados.pedidos[0]).toEqual({
      ciclo: "2026-09",
      filtros: { tipo: "prazeres", categoria: null, cartao: null },
    });
    expect(screen.getByText("25/09 · Lazer · [TEST] Banco final 1234")).toBeInTheDocument();
    expect(screen.getByText("20/09 · Sem categoria · Pix · [TEST] Banco")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /\[TEST\] Cinema/ })).toHaveAttribute("href", "/compras/t1");
    expect(screen.getByLabelText("Tipo de gasto")).toHaveValue("prazeres");
  });

  it("as setas trocam de mês mantendo os filtros; trocar e limpar filtro mudam a URL", async () => {
    const user = userEvent.setup();
    abrir("/gastos/2026-09?tipo=prazeres");
    await screen.findByText("[TEST] Cinema");
    await user.click(screen.getByRole("button", { name: "Mês anterior" }));
    expect(screen.getByTestId("rota")).toHaveTextContent("/gastos/2026-08?tipo=prazeres");
    await screen.findByText("[TEST] Cinema");
    await user.selectOptions(screen.getByLabelText("Cartão ou conta"), "k1");
    expect(screen.getByTestId("rota")).toHaveTextContent("/gastos/2026-09?tipo=prazeres&cartao=k1");
    await screen.findByText("[TEST] Cinema");
    await user.click(screen.getByRole("button", { name: "Ver todos os gastos" }));
    expect(screen.getByTestId("rota")).toHaveTextContent(/^\/gastos\/2026-09$/);
  });

  it("sem cycleKey pede o ciclo atual; sem filtro não mostra o botão de limpar", async () => {
    abrir("/gastos");
    const lista = await screen.findByRole("list");
    expect(within(lista).getAllByRole("listitem")).toHaveLength(2);
    expect(dados.pedidos[0]?.ciclo).toBe("atual");
    expect(screen.queryByRole("button", { name: "Ver todos os gastos" })).toBeNull();
  });
});

describe("tela Gastos: voltar, vazio e corte", () => {
  it("aberta por link direto, a seta volta ao relatório mesmo depois de trocar filtro (não sai do app)", async () => {
    const user = userEvent.setup();
    abrir("/gastos/2026-09");
    await screen.findByText("[TEST] Cinema");
    await user.selectOptions(screen.getByLabelText("Tipo de gasto"), "metas");
    await screen.findByText("[TEST] Cinema");
    await user.click(screen.getByRole("link", { name: "Voltar" }));
    expect(screen.getByTestId("rota")).toHaveTextContent(/^\/relatorio$/);
  });

  it("os filtros continuam na tela enquanto a nova busca não chega", async () => {
    const user = userEvent.setup();
    abrir("/gastos/2026-09");
    const tipo = await screen.findByLabelText("Tipo de gasto");
    await user.selectOptions(tipo, "metas");
    expect(screen.getByLabelText("Tipo de gasto")).toBe(tipo);
  });

  it("mês sem gastos oferece o mês atual", async () => {
    const user = userEvent.setup();
    abrir("/gastos/2026-01?tipo=metas", "vazio");
    await user.click(await screen.findByRole("button", { name: "Ver os gastos do mês atual" }));
    expect(screen.getByTestId("rota")).toHaveTextContent(/^\/gastos\/atual$/);
  });

  it("avisa quando a lista foi cortada", async () => {
    abrir("/gastos/2026-09", { ...resposta, count: 900 });
    expect(await screen.findByText("Mostrando os 2 mais recentes de 900.")).toBeInTheDocument();
    expect(textoDoCorte(500, 612)).toBe("Mostrando os 500 mais recentes de 612.");
  });
});

describe("view-model da tela Gastos", () => {
  it("busca com um filtro trocado, sem os vazios", () => {
    const f = filtrosDaBusca(new URLSearchParams("tipo=metas&cartao=k1"));
    expect(f).toEqual({ tipo: "metas", categoria: null, cartao: "k1" });
    expect(buscaCom(f, "tipo", null)).toBe("?cartao=k1");
    expect(buscaCom(f, "categoria", "c1")).toBe("?tipo=metas&categoria=c1&cartao=k1");
    expect(buscaCom({ tipo: null, categoria: null, cartao: null }, "tipo", null)).toBe("");
  });

  it("linha de detalhe", () => {
    expect(detalheDoGasto(resposta.items[0] as Resposta["items"][number])).toBe(
      "25/09 · Lazer · [TEST] Banco final 1234",
    );
  });
});
