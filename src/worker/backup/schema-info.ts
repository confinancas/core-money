// Colunas de cada tabela pelo Drizzle e a versão do banco (TASK-0108). Nomes de tabela e coluna vêm só daqui e do
// registro, nunca da requisição.
import { getTableName, is } from "drizzle-orm";
import { getTableConfig, SQLiteTable } from "drizzle-orm/sqlite-core";
import { BACKUP_TABLES, EXCLUDED_TABLES, NULLED_COLUMNS, UPSERT_TABLES } from "../../shared/backup/tables";
import * as schema from "../db/schema";

type Tabela = { name: string; columns: string[]; required: string[]; foreignKeys: string[] };

// Todas as tabelas do schema do Drizzle, com colunas (na ordem do schema) e as tabelas que elas referenciam.
let cache: Tabela[] | null = null;
export function schemaTables(): Tabela[] {
  if (cache) return cache;
  const tabelas: Tabela[] = [];
  for (const valor of Object.values(schema)) {
    if (!is(valor, SQLiteTable)) continue;
    const config = getTableConfig(valor);
    tabelas.push({
      name: getTableName(valor),
      columns: config.columns.map((c) => c.name),
      // Sem DEFAULT e sem aceitar nulo: o arquivo precisa trazer a coluna (um backup de banco anterior não a tem).
      required: config.columns.filter((c) => c.notNull && !c.hasDefault).map((c) => c.name),
      foreignKeys: config.foreignKeys.map((fk) => getTableName(fk.reference().foreignTable)),
    });
  }
  cache = tabelas;
  return tabelas;
}

function achar(tabela: string): Tabela {
  const achada = schemaTables().find((t) => t.name === tabela);
  if (!achada) throw new Error("tabela fora do schema");
  return achada;
}

export const columnsOf = (tabela: string): string[] => achar(tabela).columns;
export const requiredColumnsOf = (tabela: string): string[] => achar(tabela).required;

// Tabelas que a classificação ainda não conhece (o teste exige lista vazia).
export function unclassifiedTables(nomes: readonly string[]): string[] {
  return nomes.filter((n) => !BACKUP_TABLES.includes(n) && !(n in EXCLUDED_TABLES));
}

export { BACKUP_TABLES, NULLED_COLUMNS, UPSERT_TABLES };

// As migrações só acrescentam: a quantidade aplicada é a versão do banco.
// Tipo estrutural: o tsconfig de unidade não tem D1Database.
export async function schemaVersion(d1: {
  prepare(sql: string): { first<T>(): Promise<T | null> };
}): Promise<number> {
  const linha = await d1.prepare("SELECT COUNT(*) AS n FROM d1_migrations").first<{ n: number }>();
  return linha?.n ?? 0;
}
