import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { BACKUP_TABLES, EXCLUDED_TABLES } from "../../src/shared/backup/tables";
import { createApp } from "../../src/worker/app";
import { unclassifiedTables } from "../../src/worker/backup/schema-info";
import { semearPronto } from "./helpers/app";
import { chama, exportarPelaApi, semearDados } from "./helpers/backup";
import { COOKIE_DE_SESSAO_DE_TESTE, semearLar, semearSessao } from "./helpers/sessao";

const app = createApp();

async function prepara(transacoes = 5) {
  await semearPronto(env.DB);
  const lar = await semearLar(env.DB);
  await semearSessao(env.DB, { memberId: lar.memberId, passkeyId: lar.passkeyId });
  await semearDados(env.DB, lar, { transacoes });
  return lar;
}

beforeEach(async () => {
  await env.DB.batch(BACKUP_TABLES.map((t) => env.DB.prepare(`DROP TABLE IF EXISTS "_restore_${t}"`)));
});

describe("exportação do backup", () => {
  it("meta: versão do banco, lar, membros, conexões e as tabelas com contagem", async () => {
    const lar = await prepara();
    const r = await chama(app, "GET", "/api/backup/meta", undefined, COOKIE_DE_SESSAO_DE_TESTE);
    expect(r.status).toBe(200);
    const meta = r.corpo as {
      schemaVersion: number;
      householdId: string;
      memberIds: string[];
      connectionIds: string[];
      tables: { name: string; columns: string[]; rowCount: number }[];
    };
    const migracoes = await env.DB.prepare("SELECT COUNT(*) AS n FROM d1_migrations").first<{ n: number }>();
    expect(meta.schemaVersion).toBe(migracoes?.n);
    expect(meta.householdId).toBe(lar.householdId);
    expect(meta.memberIds).toEqual([lar.memberId]);
    expect(meta.connectionIds).toEqual(["[TEST] conn-1"]);
    expect(meta.tables.map((t) => t.name)).toEqual([...BACKUP_TABLES]);
    expect(meta.tables.find((t) => t.name === "transactions")?.rowCount).toBe(5);
  });

  it("exige sessão", async () => {
    await prepara();
    expect((await chama(app, "GET", "/api/backup/meta")).status).toBe(401);
    expect((await chama(app, "GET", "/api/backup/rows?table=households")).status).toBe(401);
  });

  it("120 linhas em 3 páginas de 50, com next pelo rowid", async () => {
    await prepara(120);
    const tamanhos: number[] = [];
    let depois = 0;
    for (;;) {
      const p = await chama(
        app,
        "GET",
        `/api/backup/rows?table=transactions&after=${depois}`,
        undefined,
        COOKIE_DE_SESSAO_DE_TESTE,
      );
      tamanhos.push((p.corpo.rows as unknown[]).length);
      if (p.corpo.next === null) break;
      depois = p.corpo.next as number;
    }
    expect(tamanhos).toEqual([50, 50, 20]);
  });

  it("tabela fora do registro: 400 tabela_invalida, inclusive as excluídas", async () => {
    await prepara();
    for (const t of ["app_secrets", "sessions", "passkeys", "sqlite_master", 'x"; DROP TABLE members;--']) {
      const r = await chama(
        app,
        "GET",
        `/api/backup/rows?table=${encodeURIComponent(t)}`,
        undefined,
        COOKIE_DE_SESSAO_DE_TESTE,
      );
      expect(r.status).toBe(400);
      expect(r.corpo.error).toBe("tabela_invalida");
    }
  });

  it("as chaves do Meu Pluggy saem NULL", async () => {
    await prepara();
    const r = await chama(
      app,
      "GET",
      "/api/backup/rows?table=pluggy_connections",
      undefined,
      COOKIE_DE_SESSAO_DE_TESTE,
    );
    const meta = await chama(app, "GET", "/api/backup/meta", undefined, COOKIE_DE_SESSAO_DE_TESTE);
    const colunas = (meta.corpo.tables as { name: string; columns: string[] }[]).find(
      (t) => t.name === "pluggy_connections",
    )?.columns as string[];
    const linha = (r.corpo.rows as unknown[][])[0] as unknown[];
    for (const c of ["client_id_enc", "client_secret_enc", "iv", "client_secret_iv"]) {
      expect(linha[colunas.indexOf(c)]).toBeNull();
    }
    expect(linha[colunas.indexOf("label")]).toBe("[TEST] Conexão 1");
  });

  it("nenhum segredo vai no arquivo: nem as chaves cifradas, nem a chave mestra, nem sessões", async () => {
    await prepara();
    const { sql } = await exportarPelaApi(app, COOKIE_DE_SESSAO_DE_TESTE);
    for (const proibido of [
      "SEGREDO-CIFRADO-TEST",
      "IV-SEGREDO-TEST",
      "claude_api_key",
      "ENC-CLIENT-ID-TEST",
      "ENC-CLIENT-SECRET-TEST",
      "IV-TEST-1",
      "IV-TEST-2",
      env.MASTER_KEY,
      "PUBLICA-TEST-0104",
      "hash-conjuge",
    ]) {
      expect(sql).not.toContain(proibido);
    }
    for (const t of Object.keys(EXCLUDED_TABLES)) expect(sql).not.toContain(`INSERT INTO "${t}"`);
    expect(sql).toContain("[TEST] Padaria d''Ouro");
  });

  it("toda tabela do banco (sqlite_master) está classificada: tabela nova sem classificação falha aqui", async () => {
    const { results } = await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' AND name NOT LIKE '\\_restore\\_%' ESCAPE '\\' AND name <> 'd1_migrations'",
    ).all<{ name: string }>();
    const nomes = results.map((r) => r.name);
    expect(unclassifiedTables(nomes)).toEqual([]);
    for (const t of BACKUP_TABLES) expect(nomes).toContain(t);
  });

  it("a ordem de BACKUP_TABLES respeita as chaves estrangeiras do banco (CREATE TABLE em sqlite_master)", async () => {
    const { results } = await env.DB.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table'").all<{
      name: string;
      sql: string;
    }>();
    for (const { name, sql } of results) {
      const i = BACKUP_TABLES.indexOf(name);
      if (i < 0) continue;
      for (const m of sql.matchAll(/REFERENCES [`"]?(\w+)[`"]?/g)) {
        const pai = m[1] as string;
        if (pai === name || !BACKUP_TABLES.includes(pai)) continue;
        expect(BACKUP_TABLES.indexOf(pai), `${pai} antes de ${name}`).toBeLessThan(i);
      }
    }
  });
});
