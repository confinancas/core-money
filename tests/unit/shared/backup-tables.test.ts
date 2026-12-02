import { describe, expect, it } from "vitest";
import {
  BACKUP_TABLES,
  EXCLUDED_TABLES,
  NULLED_COLUMNS,
  UPSERT_TABLES,
} from "../../../src/shared/backup/tables";
import { schemaTables, unclassifiedTables } from "../../../src/worker/backup/schema-info";

const tabelas = schemaTables();

describe("classificação das tabelas do backup", () => {
  it("toda tabela do schema está em BACKUP_TABLES ou em EXCLUDED_TABLES (falha quando nasce tabela nova)", () => {
    expect(unclassifiedTables(tabelas.map((t) => t.name))).toEqual([]);
  });

  it("o detector pega uma tabela nova sem classificação", () => {
    expect(unclassifiedTables(["tabela_nova"])).toEqual(["tabela_nova"]);
  });

  it("nenhuma tabela está nas duas listas, e todas as listadas existem", () => {
    const nomes = tabelas.map((t) => t.name);
    for (const t of BACKUP_TABLES) expect(t in EXCLUDED_TABLES).toBe(false);
    for (const t of [...BACKUP_TABLES, ...Object.keys(EXCLUDED_TABLES)]) expect(nomes).toContain(t);
  });

  it("as tabelas de segredos e de acesso ficam de fora", () => {
    for (const t of ["app_secrets", "passkeys", "sessions", "webauthn_challenges", "invites"]) {
      expect(BACKUP_TABLES).not.toContain(t);
    }
  });

  it("cobre as tabelas que nasceram depois da spec", () => {
    for (const t of ["insights", "alerts", "fixed_bills", "fixed_bill_occurrences", "cycles"]) {
      expect(BACKUP_TABLES).toContain(t);
    }
  });

  it("pais antes de filhos pelas chaves estrangeiras do Drizzle, começando por households e members", () => {
    expect(BACKUP_TABLES.slice(0, 2)).toEqual(["households", "members"]);
    for (const t of tabelas) {
      const i = BACKUP_TABLES.indexOf(t.name);
      if (i < 0) continue;
      for (const pai of t.foreignKeys) {
        if (pai === t.name || !BACKUP_TABLES.includes(pai)) continue;
        expect(BACKUP_TABLES.indexOf(pai), `${pai} antes de ${t.name}`).toBeLessThan(i);
      }
    }
  });

  it("as colunas anuladas e as chaves de upsert existem no schema", () => {
    for (const [t, colunas] of Object.entries(NULLED_COLUMNS)) {
      const existentes = tabelas.find((x) => x.name === t)?.columns ?? [];
      for (const c of colunas) expect(existentes).toContain(c);
    }
    for (const [t, chave] of Object.entries(UPSERT_TABLES)) {
      expect(BACKUP_TABLES).toContain(t);
      const existentes = tabelas.find((x) => x.name === t)?.columns ?? [];
      for (const c of chave) expect(existentes).toContain(c);
    }
  });
});
