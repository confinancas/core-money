import { describe, expect, it } from "vitest";
import {
  BackupFormatError,
  type BackupTable,
  backupChecksum,
  buildBackupSql,
  parseBackupSql,
} from "../../../src/shared/backup/format";

const cabecalho = {
  appVersion: "0.1.0",
  schemaVersion: 19,
  createdAt: "2026-12-01T12:00:00.000Z",
  householdId: "h1",
  memberIds: ["m1", "m2"],
};

const tabelas: BackupTable[] = [
  {
    name: "transactions",
    columns: ["id", "name", "cents", "note"],
    rows: [
      ["a", "[TEST] Padaria d'Ouro", -1250, null],
      ["b", "linha 1\nlinha 2; DROP TABLE x;", 0, "Açaí 🍇 ''"],
      ["c", "", 99, "-- comentário"],
    ],
  },
  { name: "vazia", columns: ["id"], rows: [] },
  { name: "categorias", columns: ["id"], rows: [["x"]] },
];

describe("formato do backup", () => {
  it("ida e volta: aspas, quebra de linha, acentos, emoji, NULL e centavos negativos", async () => {
    const sql = await buildBackupSql({ ...cabecalho, tables: tabelas });
    const lido = await parseBackupSql(sql);
    expect(lido.tables.map((t) => [t.name, t.rows])).toEqual(tabelas.map((t) => [t.name, t.rows]));
    expect(lido.householdId).toBe("h1");
    expect(lido.memberIds).toEqual(["m1", "m2"]);
    expect(lido.schemaVersion).toBe(19);
    expect(lido.totalRows).toBe(4);
  });

  it("o arquivo é SQL com cabeçalho e INSERTs", async () => {
    const sql = await buildBackupSql({ ...cabecalho, tables: tabelas });
    expect(sql.startsWith("-- matrimoney-backup v1\n")).toBe(true);
    expect(sql).toContain('INSERT INTO "transactions" ("id", "name", "cents", "note") VALUES');
    expect(sql).toContain("-- table vazia 0");
  });

  const ok = () => buildBackupSql({ ...cabecalho, tables: tabelas });

  it.each([
    ["DROP TABLE", "DROP TABLE transactions;\n"],
    ["INSERT ... SELECT", 'INSERT INTO "categorias" ("id") SELECT id FROM members;\n'],
    ["comando sem ponto e vírgula", 'INSERT INTO "categorias" ("id") VALUES (\'z\')\n'],
    ["comentário no meio", "-- oi\n"],
    ["valor que não é literal", 'INSERT INTO "categorias" ("id") VALUES (abc);\n'],
  ])("rejeita %s", async (_nome, extra) => {
    const sql = (await ok()) + extra;
    await expect(parseBackupSql(sql)).rejects.toBeInstanceOf(BackupFormatError);
  });

  it("rejeita soma de verificação diferente (linha alterada)", async () => {
    const sql = (await ok()).replace("-1250", "-1251");
    await expect(parseBackupSql(sql)).rejects.toThrow("Este arquivo não é um backup do Matrimoney.");
  });

  it("rejeita linha apagada e texto qualquer", async () => {
    const sql = await ok();
    await expect(parseBackupSql(sql.replace(/INSERT INTO "categorias".*\n/, ""))).rejects.toBeInstanceOf(
      BackupFormatError,
    );
    await expect(parseBackupSql("olá, mundo\n")).rejects.toBeInstanceOf(BackupFormatError);
    await expect(parseBackupSql("")).rejects.toBeInstanceOf(BackupFormatError);
  });

  it("a soma muda com o conteúdo", async () => {
    expect(await backupChecksum(tabelas)).not.toBe(await backupChecksum([tabelas[0] as BackupTable]));
  });
});
