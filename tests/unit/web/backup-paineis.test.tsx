import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { encryptBackup } from "@/backup/crypto";
import { ExportPanel } from "@/backup/ExportPanel";
import { RestorePanel } from "@/backup/RestorePanel";
import { buildBackupSql } from "../../../src/shared/backup/format";

afterEach(() => cleanup());

describe("painéis do backup", () => {
  it("BAIXAR BACKUP só habilita com 10+ caracteres e as duas senhas iguais", async () => {
    const user = userEvent.setup();
    render(<ExportPanel />);
    const botao = screen.getByRole("button", { name: "Baixar backup" });
    expect(botao).toBeDisabled();
    await user.type(screen.getByLabelText("Senha do backup"), "curta");
    await user.type(screen.getByLabelText("Repita a senha"), "curta");
    expect(botao).toBeDisabled();
    await user.clear(screen.getByLabelText("Senha do backup"));
    await user.clear(screen.getByLabelText("Repita a senha"));
    await user.type(screen.getByLabelText("Senha do backup"), "senha-bem-longa");
    await user.type(screen.getByLabelText("Repita a senha"), "senha-bem-longa");
    expect(botao).toBeEnabled();
    await user.clear(screen.getByLabelText("Repita a senha"));
    await user.type(screen.getByLabelText("Repita a senha"), "senha-diferente");
    expect(botao).toBeDisabled();
  });

  it("restaurar: campo de arquivo sem accept; senha errada mostra a mensagem; APAGAR E RESTAURAR exige a caixa; sem confirm()", async () => {
    const confirmar = vi.fn();
    vi.stubGlobal("confirm", confirmar);
    const user = userEvent.setup();
    const sql = await buildBackupSql({
      appVersion: "0",
      schemaVersion: 1,
      createdAt: "2026-12-01T15:30:00.000Z",
      householdId: "h",
      memberIds: ["m"],
      tables: [{ name: "fx_rates", columns: ["currency"], rows: [["USD"]] }],
    });
    const arquivo = new File([await encryptBackup(sql, "senha-certa-123", 1000)], "b.sql.enc");

    render(<RestorePanel iterations={1000} />);
    expect(screen.getByLabelText("Arquivo do backup")).not.toHaveAttribute("accept");
    await user.upload(screen.getByLabelText("Arquivo do backup"), arquivo);
    await user.type(screen.getByLabelText("Senha do backup"), "senha-errada-123");
    await user.click(screen.getByRole("button", { name: "Continuar" }));
    expect(await screen.findByText("Senha errada ou arquivo corrompido. Nada foi apagado.")).toBeVisible();

    await user.clear(screen.getByLabelText("Senha do backup"));
    await user.type(screen.getByLabelText("Senha do backup"), "senha-certa-123");
    await user.click(screen.getByRole("button", { name: "Continuar" }));
    expect(await screen.findByText(/Backup de 01\/12\/2026 às 12:30 · 1 linhas/)).toBeVisible();
    const apagar = screen.getByRole("button", { name: "Apagar e restaurar" });
    expect(apagar).toBeDisabled();
    await user.click(screen.getByLabelText("Entendi que os dados atuais serão apagados"));
    expect(apagar).toBeEnabled();
    expect(confirmar).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
