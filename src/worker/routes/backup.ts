// Exportação do backup (TASK-0108): GET /api/backup/meta e GET /api/backup/rows, com sessão. O navegador monta o arquivo.
import { Hono } from "hono";
import { BACKUP_PAGE_SIZE, BACKUP_TABLES, NULLED_COLUMNS } from "../../shared/backup/tables";
import { columnsOf, schemaVersion } from "../backup/schema-info";
import type { AppEnv } from "../env";
import { requireHousehold, type SessionResolver } from "../household/context";
import { apiError } from "../http/errors";

export function backupRoutes(resolveSession: SessionResolver): Hono<AppEnv> {
  const rotas = new Hono<AppEnv>();
  rotas.use(requireHousehold(resolveSession));

  rotas.get("/meta", async (c) => {
    const d1 = c.var.db.$client;
    const [lar, membros, conexoes, ...contagens] = await d1.batch([
      d1.prepare("SELECT id FROM households LIMIT 1"),
      d1.prepare("SELECT id FROM members ORDER BY created_at, id"),
      d1.prepare("SELECT id FROM pluggy_connections ORDER BY id"),
      ...BACKUP_TABLES.map((t) => d1.prepare(`SELECT COUNT(*) AS n FROM "${t}"`)),
    ]);
    const householdId = (lar?.results[0] as { id: string } | undefined)?.id;
    if (!householdId) return apiError(c, 404, "lar_inexistente", "Não há dados para guardar.");
    return c.json({
      schemaVersion: await schemaVersion(d1),
      appVersion: c.var.versao,
      householdId,
      memberIds: ((membros as D1Result).results as { id: string }[]).map((m) => m.id),
      connectionIds: ((conexoes as D1Result).results as { id: string }[]).map((m) => m.id),
      tables: BACKUP_TABLES.map((name, i) => ({
        name,
        columns: columnsOf(name),
        rowCount: ((contagens[i] as D1Result).results[0] as { n: number }).n,
      })),
    });
  });

  rotas.get("/rows", async (c) => {
    const tabela = c.req.query("table") ?? "";
    if (!BACKUP_TABLES.includes(tabela)) {
      return apiError(c, 400, "tabela_invalida", "Tabela inválida.");
    }
    const depoisDe = Number(c.req.query("after") ?? "0");
    if (!Number.isInteger(depoisDe) || depoisDe < 0) {
      return apiError(c, 400, "dados_invalidos", "Dados inválidos.");
    }
    const anuladas = NULLED_COLUMNS[tabela] ?? [];
    const colunas = columnsOf(tabela)
      .map((nome) => (anuladas.includes(nome) ? `NULL AS "${nome}"` : `"${nome}"`))
      .join(", ");
    const linhas = await c.var.db.$client
      .prepare(
        `SELECT rowid AS _rowid, ${colunas} FROM "${tabela}" WHERE rowid > ?1 ORDER BY rowid LIMIT ${BACKUP_PAGE_SIZE}`,
      )
      .bind(depoisDe)
      .raw<[number, ...(string | number | null)[]]>();
    const ultima = linhas[linhas.length - 1];
    return c.json({
      rows: linhas.map(([, ...valores]) => valores),
      next: linhas.length === BACKUP_PAGE_SIZE && ultima ? ultima[0] : null,
    });
  });

  return rotas;
}
