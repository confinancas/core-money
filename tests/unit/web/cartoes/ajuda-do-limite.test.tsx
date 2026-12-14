import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";
import { AjudaDoLimite } from "@/screens/cartoes/AjudaDoLimite";

afterEach(() => cleanup());

describe("ajuda do limite", () => {
  it("o ? abre o modal que explica o limite ajustado no banco, e Fechar o fecha e devolve o foco ao ?", async () => {
    const user = userEvent.setup();
    render(<AjudaDoLimite />);
    expect(screen.queryByRole("dialog")).toBeNull();
    const ajuda = screen.getByRole("button", { name: "Sobre o limite" });
    await user.click(ajuda);
    expect(screen.getByRole("dialog", { name: "Sobre o limite" })).toBeInTheDocument();
    expect(screen.getByText(/ajustou o limite do cartão para um valor mais baixo/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Fechar" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(ajuda).toHaveFocus();
  });
});
