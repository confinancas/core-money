import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CycleSummary } from "../../../../src/shared/cycle-summary";
import { StackedBar } from "../../../../src/web/components/charts/StackedBar";
import { HideValuesProvider } from "../../../../src/web/components/ui/hide-values";
import { Inicio } from "../../../../src/web/screens/Inicio";

// Tela Início (TASK-0401) com as três leituras trocadas por dados [TEST]: os blocos aparecem, o olho borra só os
// valores (os percentuais ficam), e o estado vazio sem bancos mostra só o cartão de conectar.

const dados = vi.hoisted(() => ({ atual: null as unknown, falha: false }));

vi.mock("../../../../src/web/api/home", () => ({
  fetchInicio: async () => {
    if (dados.falha) throw new Error("falhou");
    return dados.atual;
  },
}));
vi.mock("../../../../src/web/app/useBreakpoint", () => ({ useBreakpoint: () => "celular" }));
vi.mock("../../../../src/web/screens/notificacoes/useUnreadCount", () => ({
  useUnreadCount: () => ({ count: 0, recarregar: () => {} }),
  rotuloDoSino: () => "Notificações",
}));

const summary = {
  today: "2026-10-11",
  cycle: {
    key: "2026-10",
    label: "Outubro",
    startsOn: "2026-10-11",
    endsOn: "2026-11-10",
    dayIndex: 1,
    totalDays: 31,
    daysLeft: 31,
    isCurrent: true,
  },
  provisional: false,
  prevCycleKey: "2026-09",
  prevIncomeCents: 1_656_870,
  limitPct: 65,
  spendLimitCents: 1_076_966,
  spentCents: 641_000,
  spentPct: 60,
  remainingCents: 435_966,
  pace: {
    prevCycleKey: "2026-09",
    prevSameDayDate: "2026-09-11",
    spentToDateCents: 641_000,
    prevSameDaySpentCents: 500_000,
    deltaPct: 28,
  },
  dailyTargetCents: 17_838,
  targetComputedOn: "2026-10-11",
  canSpendTodayCents: 12_741,
  canSpendDiffCents: -5_097,
  shortfallCents: 0,
  recurring: { totalCents: 0, pendingCents: 0 },
  deposit: {
    pendingCents: 0,
    balanceCents: 0,
    overdraftCents: 0,
    neededCents: 30_000,
    balancesAt: null,
    balanceBanks: [],
    balanceClosedAt: null,
  },
} as CycleSummary;

const home = (hasBanks: boolean) => ({
  hasBanks,
  limitSplit: { fixos: 35, conforto: 10, educacao: 5, extras: 5, prazeres: 10 },
  closings: [],
  categories: [{ id: "k1", name: "[TEST] Mercado", amountCents: 178_000, children: [] }],
  insight: { text: "[TEST] já comprometidos 6.410,00", localDate: "2026-10-11", alert: false },
  lastSync: null,
  failedBanks: [],
  nextCycle: { key: "2026-11", startsOn: "2026-11-11", endsOn: "2026-12-10", committedCents: 0 },
  accounts: [],
});

const fila = {
  counts: { todos: 0, pix: 0, cartao: 0, entradas: 0 },
  suggested: { todos: 0, pix: 0, cartao: 0, entradas: 0 },
  items: [],
  nextCursor: null,
  hoje: "2026-10-11",
};

const montar = () =>
  render(
    <MemoryRouter>
      <HideValuesProvider>
        <Inicio />
      </HideValuesProvider>
    </MemoryRouter>,
  );

afterEach(() => {
  cleanup();
  dados.falha = false;
});

describe("Início", () => {
  it("mostra os blocos e o olho borra os valores, não os percentuais", async () => {
    dados.atual = { summary, home: home(true), queue: fila };
    montar();
    expect(await screen.findByText("Domingo, 11/10 · dia 1 de 31")).toBeTruthy();
    expect(screen.getByText("Limite de gasto do ciclo")).toBeTruthy();
    expect(screen.getByText("Insight do dia")).toBeTruthy();
    expect(screen.queryByText("Para categorizar")).toBeNull();
    expect(screen.getByText("+28%").closest("[data-v]")).toBeNull();

    const valores = document.querySelectorAll("[data-v]");
    expect(valores.length).toBeGreaterThan(5);
    // O insight também tem valor sensível.
    expect(screen.getByText(/já comprometidos/).querySelector("[data-v]")).not.toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "Ocultar valores" }));
    expect(document.documentElement.classList.contains("mm-oculto")).toBe(true);
  });

  it("sem bancos: só o topo e o cartão de conectar", async () => {
    dados.atual = { summary, home: home(false), queue: fila };
    montar();
    expect(await screen.findByText("Nenhum banco conectado")).toBeTruthy();
    expect(screen.queryByText("Limite de gasto do ciclo")).toBeNull();
    expect(screen.getByRole("button", { name: "Conectar banco" })).toBeTruthy();
  });

  it("erro em qualquer rota: mensagem e Tentar de novo", async () => {
    dados.falha = true;
    montar();
    expect(await screen.findByText("Não deu para carregar o Início.")).toBeTruthy();
    dados.falha = false;
    dados.atual = { summary, home: home(true), queue: fila };
    await userEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await waitFor(() => expect(screen.getByText("Limite de gasto do ciclo")).toBeTruthy());
  });
});

describe("StackedBar", () => {
  it("larguras proporcionais e ignora o segmento zero", () => {
    const { container } = render(
      <StackedBar
        segments={[
          { key: "a", value: 35, color: "#111" },
          { key: "b", value: 0, color: "#222" },
          { key: "c", value: 10, color: "#333" },
        ]}
      />,
    );
    const segmentos = container.querySelectorAll("[data-segment]");
    expect(segmentos).toHaveLength(2);
    expect((segmentos[0] as HTMLElement).style.flexGrow).toBe("35");
    expect((segmentos[1] as HTMLElement).style.flexGrow).toBe("10");
  });
});
