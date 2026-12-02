import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../../src/web/push/inscricao", () => ({
  estadoDoPush: vi.fn(),
  lerConfigDoPush: vi.fn(),
  ativar: vi.fn(),
  desligadoNesteAparelho: vi.fn(() => false),
}));

import { CartaoAtivarAvisos } from "../../../../src/web/push/CartaoAtivarAvisos";
import { ativar, estadoDoPush, lerConfigDoPush } from "../../../../src/web/push/inscricao";

// Cartão do Início (TASK-0704, cenários 1, 8, 9 e 10): só consulta o servidor quando faz sentido.
beforeEach(() => {
  localStorage.clear();
  vi.mocked(lerConfigDoPush).mockResolvedValue({ enabled: true, publicKey: "x" });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("CartaoAtivarAvisos", () => {
  it("inativo com push ligado: mostra o cartão, e ativar o esconde", async () => {
    vi.mocked(estadoDoPush).mockResolvedValue("inativo");
    vi.mocked(ativar).mockResolvedValue("ativo");
    render(<CartaoAtivarAvisos />);
    await userEvent.click(await screen.findByRole("button", { name: "Ativar" }));
    expect(ativar).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Receber avisos neste aparelho")).toBeNull();
  });

  it("permissão negada no toque: mostra o bloqueio, só com 'Agora não'", async () => {
    vi.mocked(estadoDoPush).mockResolvedValue("inativo");
    vi.mocked(ativar).mockResolvedValue("negado");
    render(<CartaoAtivarAvisos />);
    await userEvent.click(await screen.findByRole("button", { name: "Ativar" }));
    expect(await screen.findByText(/estão bloqueadas neste aparelho/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Ativar" })).toBeNull();
  });

  it("'Agora não' esconde por 30 dias: a abertura seguinte nem consulta o navegador nem o servidor", async () => {
    vi.mocked(estadoDoPush).mockResolvedValue("inativo");
    const { unmount } = render(<CartaoAtivarAvisos />);
    await userEvent.click(await screen.findByRole("button", { name: "Agora não" }));
    expect(screen.queryByText("Receber avisos neste aparelho")).toBeNull();
    unmount();
    vi.mocked(lerConfigDoPush).mockClear();
    render(<CartaoAtivarAvisos />);
    await Promise.resolve();
    expect(lerConfigDoPush).not.toHaveBeenCalled();
    expect(screen.queryByText("Receber avisos neste aparelho")).toBeNull();
  });

  it("iPhone sem instalar: o texto de instalação e nenhuma chamada ao servidor", async () => {
    vi.mocked(estadoDoPush).mockResolvedValue("instale");
    render(<CartaoAtivarAvisos />);
    expect(await screen.findByText(/adicione o .* à Tela de Início/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Ativar" })).toBeNull();
    expect(lerConfigDoPush).not.toHaveBeenCalled();
  });

  it.each(["ativo", "negado", "sem_suporte"] as const)(
    "estado %s: sem cartão e sem chamada ao servidor",
    async (e) => {
      vi.mocked(estadoDoPush).mockResolvedValue(e);
      render(<CartaoAtivarAvisos />);
      await vi.waitFor(() => expect(estadoDoPush).toHaveBeenCalled());
      expect(screen.queryByText("Receber avisos neste aparelho")).toBeNull();
      expect(lerConfigDoPush).not.toHaveBeenCalled();
    },
  );

  it("push desligado no servidor: sem cartão", async () => {
    vi.mocked(estadoDoPush).mockResolvedValue("inativo");
    vi.mocked(lerConfigDoPush).mockResolvedValue({ enabled: false });
    render(<CartaoAtivarAvisos />);
    await vi.waitFor(() => expect(lerConfigDoPush).toHaveBeenCalled());
    expect(screen.queryByText("Receber avisos neste aparelho")).toBeNull();
  });
});
