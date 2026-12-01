import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlannedPercentages } from "../../../src/shared/spend-types";

// Gravação dos percentuais (TASK-0803, achado R2-1 da TASK-0802): um toque feito durante um PATCH que volta ao valor
// gravado antes não pode deixar a tela com "Salvo" e um valor diferente do banco.

const PADRAO: PlannedPercentages = {
  fixos: 35,
  conforto: 10,
  educacao: 5,
  extras: 5,
  metas: 10,
  prazeres: 10,
};

const api = vi.hoisted(() => ({
  fetchSpendTypes: vi.fn(),
  savePercentages: vi.fn(),
}));
vi.mock("../../../src/web/api/spend-types", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/web/api/spend-types")>()),
  ...api,
}));

const { TiposGasto } = await import("../../../src/web/screens/configuracoes/TiposGasto");

const resposta = {
  percentages: PADRAO,
  investmentsPct: 25,
  limitPct: 65,
  base: null,
  currentLimit: null,
  categories: [],
  automaticRules: [],
  recentDestinations: [],
};

beforeEach(() => {
  vi.useFakeTimers();
  api.fetchSpendTypes.mockResolvedValue(resposta);
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("TiposGasto: gravar depois do PATCH pendente", () => {
  it('"+", PATCH pendente, "−", resposta: sai um segundo PATCH com o valor da tela', async () => {
    let responder: () => void = () => undefined;
    api.savePercentages.mockImplementationOnce(() => new Promise<void>((resolve) => (responder = resolve)));
    api.savePercentages.mockResolvedValue(undefined);

    render(
      <MemoryRouter>
        <TiposGasto />
      </MemoryRouter>,
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    fireEvent.click(screen.getByLabelText("Aumentar Custos fixos"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700);
    });
    expect(api.savePercentages).toHaveBeenCalledTimes(1);
    expect(api.savePercentages.mock.calls[0]?.[0]).toMatchObject({ fixos: 36 });

    // O toque que volta ao valor que estava gravado, com o PATCH ainda no ar.
    fireEvent.click(screen.getByLabelText("Diminuir Custos fixos"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700);
    });
    expect(api.savePercentages).toHaveBeenCalledTimes(1);

    await act(async () => {
      responder();
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(700);
    });
    expect(api.savePercentages).toHaveBeenCalledTimes(2);
    expect(api.savePercentages.mock.calls[1]?.[0]).toMatchObject({ fixos: 35 });
  });
});
