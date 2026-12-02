import { describe, expect, it } from "vitest";
import {
  BackupSemCabecalhoError,
  BackupSenhaError,
  decryptBackup,
  encryptBackup,
} from "../../../src/web/backup/crypto";

const IT = 1000;
const TEXTO = "-- matrimoney-backup v1\n[TEST] Açaí 🍇\n";

describe("cifra do backup", () => {
  it("ida e volta", async () => {
    const bytes = await encryptBackup(TEXTO, "uma-senha-longa", IT);
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("MMBK1");
    expect(await decryptBackup(bytes, "uma-senha-longa", IT)).toBe(TEXTO);
  });

  it("o texto não aparece em claro no arquivo", async () => {
    const bytes = await encryptBackup(TEXTO, "uma-senha-longa", IT);
    expect(new TextDecoder("latin1").decode(bytes)).not.toContain("matrimoney-backup");
  });

  it("senha errada", async () => {
    const bytes = await encryptBackup(TEXTO, "uma-senha-longa", IT);
    await expect(decryptBackup(bytes, "outra-senha-longa", IT)).rejects.toBeInstanceOf(BackupSenhaError);
  });

  it("um byte trocado", async () => {
    const bytes = await encryptBackup(TEXTO, "uma-senha-longa", IT);
    bytes[bytes.length - 3] = (bytes[bytes.length - 3] as number) ^ 1;
    await expect(decryptBackup(bytes, "uma-senha-longa", IT)).rejects.toBeInstanceOf(BackupSenhaError);
  });

  it("sem MMBK1", async () => {
    await expect(
      decryptBackup(new TextEncoder().encode("-- sql puro".repeat(10)), "x", IT),
    ).rejects.toBeInstanceOf(BackupSemCabecalhoError);
  });
});
