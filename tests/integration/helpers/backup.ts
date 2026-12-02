// Auxiliares dos testes do backup (TASK-0108): dados [TEST] em todas as tabelas, leitura do banco inteiro e um
// cliente que fala o mesmo protocolo do navegador (meta, páginas de 50, begin, rows, finish).
import type { Hono } from "hono";
import {
  type BackupTable,
  type BackupValue,
  buildBackupSql,
  type ParsedBackup,
  parseBackupSql,
} from "../../../src/shared/backup/format";
import { BACKUP_PAGE_SIZE, BACKUP_TABLES, EXCLUDED_TABLES } from "../../../src/shared/backup/tables";
import type { AppEnv } from "../../../src/worker/env";
import { callApi } from "./app";

type Resp = { status: number; corpo: Record<string, unknown> };

export async function chama(
  app: Hono<AppEnv>,
  metodo: string,
  caminho: string,
  corpo?: unknown,
  cookie?: string,
): Promise<Resp> {
  const r = await callApi(app, metodo, caminho, corpo, cookie ? { cookie } : {});
  return { status: r.status, corpo: (await r.json().catch(() => ({}))) as Record<string, unknown> };
}

// Cenário [TEST] com linhas em todas as tabelas de dados. `transacoes` linhas em transactions (CTE recursiva).
export async function semearDados(
  d1: D1Database,
  ids: { householdId: string; memberId: string },
  opcoes: { transacoes?: number; conjuge?: boolean } = {},
): Promise<{ conjugeId: string | null }> {
  const { householdId: lar, memberId } = ids;
  const agora = "2026-11-20T12:00:00.000Z";
  const conjugeId = opcoes.conjuge ? "[TEST] conjuge-1" : null;
  const n = opcoes.transacoes ?? 5;
  const comandos: D1PreparedStatement[] = [];
  if (conjugeId) {
    comandos.push(
      d1
        .prepare(
          "INSERT INTO members (id, household_id, name, email, role, created_at) VALUES (?, ?, '[TEST] Pessoa B', 'pessoa.b@example.com', 'conjuge', ?)",
        )
        .bind(conjugeId, lar, agora),
      d1
        .prepare(
          "INSERT INTO passkeys (id, member_id, public_key, counter, transports, device_name, added_via, created_at, last_used_at) VALUES ('[TEST] cred-conjuge', ?, 'PUB-B', 0, NULL, 'Android', 'convite', ?, NULL)",
        )
        .bind(conjugeId, agora),
      d1
        .prepare(
          "INSERT INTO sessions (token_hash, member_id, passkey_id, created_at, last_seen_at, expires_at, notices_seen_at) VALUES ('hash-conjuge', ?, '[TEST] cred-conjuge', ?, ?, '2099-01-01T00:00:00.000Z', NULL)",
        )
        .bind(conjugeId, agora, agora),
    );
  }
  comandos.push(
    d1
      .prepare(
        "INSERT INTO pluggy_connections (id, household_id, label, cpf_masked, client_id_enc, iv, client_secret_enc, client_secret_iv, created_at) VALUES ('[TEST] conn-1', ?, '[TEST] Conexão 1', '***.123.456-**', 'ENC-CLIENT-ID-TEST', 'IV-TEST-1', 'ENC-CLIENT-SECRET-TEST', 'IV-TEST-2', ?)",
      )
      .bind(lar, agora),
    d1.prepare(
      "INSERT INTO bank_items (id, connection_id, institution_name, status, created_at) VALUES ('[TEST] item-1', '[TEST] conn-1', '[TEST] Banco', 'ativo', '2026-11-20T12:00:00.000Z')",
    ),
    d1.prepare(
      "INSERT INTO sync_runs (id, bank_item_id, kind, started_at) VALUES ('[TEST] run-1', '[TEST] item-1', 'manual', '2026-11-20T12:00:00.000Z')",
    ),
    d1.prepare(
      "INSERT INTO accounts (id, bank_item_id, kind, name, balance_cents, balance_at) VALUES ('[TEST] conta-1', '[TEST] item-1', 'corrente', '[TEST] Conta', -12345, '2026-11-20T12:00:00.000Z')",
    ),
    d1
      .prepare(
        `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
         INSERT INTO transactions (id, household_id, external_id, bank_item_id, account_id, movement, occurred_at, local_date, amount_cents, original_description, last_seen_at)
         SELECT '[TEST] tx-' || i, ?, 'ext-' || i, '[TEST] item-1', '[TEST] conta-1', 'compra', '2026-11-10T12:00:00.000Z', '2026-11-10', -(i * 100 + 7), '[TEST] Padaria d''Ouro ' || i || char(10) || 'Açaí 🍇', '2026-11-20T12:00:00.000Z' FROM n`,
      )
      .bind(n, lar),
    d1
      .prepare(
        "INSERT INTO cycles (household_id, key, starts_on, ends_on, income_snapshot_json) VALUES (?, '2026-11', '2026-11-11', '2026-12-10', '{\"fi-1\":500000}')",
      )
      .bind(lar),
    d1
      .prepare(
        "INSERT INTO categories (id, household_id, name, color, parent_id, sort) VALUES ('[TEST] cat-filha', ?, '[TEST] Filha', '#112233', '[TEST] cat-mae', 1), ('[TEST] cat-mae', ?, '[TEST] Mãe', '#445566', NULL, 0)",
      )
      .bind(lar, lar),
    d1
      .prepare(
        "INSERT INTO ai_rules_document (household_id, text, updated_at) VALUES (?, '[TEST] regras', ?)",
      )
      .bind(lar, agora),
    d1
      .prepare(
        "INSERT INTO fixed_incomes (id, household_id, name, currency, amount_cents, usual_day, arrival) VALUES ('[TEST] fi-1', ?, '[TEST] Salário', 'BRL', 500000, 5, 'auto')",
      )
      .bind(lar),
    d1
      .prepare(
        "INSERT INTO fixed_bills (id, household_id, name, amount_cents, due_day, payment_method, source) VALUES ('[TEST] fb-1', ?, '[TEST] Aluguel', 120000, 10, 'boleto', 'manual')",
      )
      .bind(lar),
    d1.prepare(
      "INSERT INTO fixed_bill_occurrences (id, fixed_bill_id, cycle_key, due_on, expected_cents, status) VALUES ('[TEST] fbo-1', '[TEST] fb-1', '2026-11', '2026-11-10', 120000, 'pendente')",
    ),
    d1
      .prepare(
        "INSERT INTO notifications (id, household_id, kind, title, body, link, dedupe_key, created_at) VALUES ('[TEST] nt-1', ?, 'insight', '[TEST] t', '[TEST] b', '/inicio', 'dk-1', ?)",
      )
      .bind(lar, agora),
    d1
      .prepare(
        "INSERT INTO alerts (id, household_id, kind, threshold, enabled, created_by, status, created_at) VALUES ('[TEST] al-1', ?, 'limite_pct', 80, 1, 'member', 'ativo', ?)",
      )
      .bind(lar, agora),
    d1
      .prepare("INSERT INTO notification_prefs (household_id, kind, enabled) VALUES (?, 'insight', 1)")
      .bind(lar),
    d1
      .prepare(
        "INSERT INTO insights (id, household_id, kind, cycle_key, local_date, text, status, created_at, updated_at) VALUES ('[TEST] in-1', ?, 'dia', '2026-11', '2026-11-20', '[TEST] texto', 'pronto', ?, ?)",
      )
      .bind(lar, agora, agora),
    d1
      .prepare(
        "INSERT INTO ai_batches (id, household_id, purpose, cycle_key, batch_id, status, attempts, numbers_json, submitted_at) VALUES ('[TEST] ab-1', ?, 'resumo_mes', '2026-11', 'msgbatch_TEST', 'enviado', 1, '{\"total\":1}', '2026-11-20T12:00:00.000Z')",
      )
      .bind(lar),
    d1.prepare("INSERT INTO feature_flags (name, enabled) VALUES ('assistente', 1)"),
    d1.prepare(
      "INSERT INTO fx_rates (currency, date, rate, source) VALUES ('USD', '2026-11-20', 54212, 'ptax')",
    ),
    d1.prepare(
      "INSERT INTO categorization_queue (transaction_id, enqueued_at, attempts) VALUES ('[TEST] tx-1', '2026-11-20T12:00:00.000Z', 0)",
    ),
    // Segredos desta instalação: nunca podem aparecer no backup.
    d1.prepare(
      "INSERT INTO app_secrets (name, ciphertext, iv, updated_at) VALUES ('claude_api_key', 'SEGREDO-CIFRADO-TEST', 'IV-SEGREDO-TEST', '2026-11-20T12:00:00.000Z')",
    ),
  );
  await d1.batch(comandos);
  return { conjugeId };
}

// Todas as linhas das tabelas do backup, em ordem estável (por JSON), para comparar bancos.
export async function lerTudo(d1: D1Database, tabelas: readonly string[] = BACKUP_TABLES) {
  const saida: Record<string, string[]> = {};
  for (const t of tabelas) {
    const { results } = await d1.prepare(`SELECT * FROM "${t}"`).all();
    saida[t] = results.map((r) => JSON.stringify(r)).sort();
  }
  return saida;
}

// Apaga tudo (instalação "vazia"), filhos antes dos pais.
export async function esvaziarTudo(d1: D1Database): Promise<void> {
  const ordem = [
    "sessions",
    "passkeys",
    "invites",
    ...[...BACKUP_TABLES].reverse(),
    ...Object.keys(EXCLUDED_TABLES).filter((t) => !["sessions", "passkeys", "invites"].includes(t)),
  ];
  await d1.batch(ordem.map((t) => d1.prepare(`DELETE FROM "${t}"`)));
}

// Exporta pela API, em páginas, e devolve o arquivo .sql já montado e relido (como o navegador faz).
export async function exportarPelaApi(
  app: Hono<AppEnv>,
  cookie: string,
): Promise<{ sql: string; backup: ParsedBackup }> {
  const meta = await chama(app, "GET", "/api/backup/meta", undefined, cookie);
  if (meta.status !== 200) throw new Error(`meta ${meta.status}`);
  const m = meta.corpo as {
    schemaVersion: number;
    appVersion: string;
    householdId: string;
    memberIds: string[];
    tables: { name: string; columns: string[] }[];
  };
  const tables: BackupTable[] = [];
  for (const t of m.tables) {
    const rows: BackupValue[][] = [];
    let depois = 0;
    for (;;) {
      const p = await chama(
        app,
        "GET",
        `/api/backup/rows?table=${t.name}&after=${depois}`,
        undefined,
        cookie,
      );
      rows.push(...(p.corpo.rows as BackupValue[][]));
      if (p.corpo.next === null) break;
      depois = p.corpo.next as number;
    }
    tables.push({ name: t.name, columns: t.columns, rows });
  }
  const sql = await buildBackupSql({
    appVersion: m.appVersion,
    schemaVersion: m.schemaVersion,
    createdAt: new Date().toISOString(),
    householdId: m.householdId,
    memberIds: m.memberIds,
    tables,
  });
  return { sql, backup: await parseBackupSql(sql) };
}

// Restaura pela API como o navegador: begin, páginas de 50, finish. Devolve a resposta do finish.
export async function restaurarPelaApi(
  app: Hono<AppEnv>,
  backup: ParsedBackup,
  cookie: string,
  antesDoFinish?: () => Promise<void>,
): Promise<Resp> {
  const begin = await chama(
    app,
    "POST",
    "/api/restore/begin",
    {
      schemaVersion: backup.schemaVersion,
      householdId: backup.householdId,
      memberIds: backup.memberIds,
      rowCount: backup.totalRows,
    },
    cookie,
  );
  if (begin.status !== 200) return begin;
  for (const t of backup.tables) {
    for (let i = 0; i < t.rows.length; i += BACKUP_PAGE_SIZE) {
      const r = await chama(
        app,
        "POST",
        "/api/restore/rows",
        { table: t.name, columns: t.columns, rows: t.rows.slice(i, i + BACKUP_PAGE_SIZE) },
        cookie,
      );
      if (r.status !== 200) return r;
    }
  }
  await antesDoFinish?.();
  const conexoes = backup.tables.find((t) => t.name === "pluggy_connections");
  const idCol = conexoes?.columns.indexOf("id") ?? -1;
  return chama(
    app,
    "POST",
    "/api/restore/finish",
    {
      householdId: backup.householdId,
      memberIds: backup.memberIds,
      connectionIds: conexoes && idCol >= 0 ? conexoes.rows.map((l) => l[idCol]) : [],
      counts: Object.fromEntries(backup.tables.map((t) => [t.name, t.rows.length])),
      columns: Object.fromEntries(backup.tables.map((t) => [t.name, t.columns])),
    },
    cookie,
  );
}
