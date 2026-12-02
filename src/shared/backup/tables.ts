// Quais tabelas entram no backup (TASK-0108, ADR-009). Toda tabela do schema está aqui ou em EXCLUDED_TABLES:
// o teste backup-tables falha quando nasce uma tabela sem classificação. Quem criar tabela classifica.

// Ordem de restauração: pais antes de filhos (o teste confere pelas chaves estrangeiras).
export const BACKUP_TABLES: readonly string[] = [
  "households",
  "members",
  "pluggy_connections",
  "bank_items",
  "sync_runs",
  "accounts",
  "cards",
  "bills",
  "transactions",
  "cycles",
  "categories",
  "rules",
  "automatic_rules",
  "ai_rules_document",
  "fixed_incomes",
  "fixed_income_receipts",
  "fixed_bills",
  "fixed_bill_occurrences",
  "notifications",
  "alerts",
  "notification_prefs",
  "insights",
  // Estado do resumo do mês por ciclo (TASK-1002): sem ela, a instalação restaurada pagaria os lotes de novo.
  "ai_batches",
  "feature_flags",
  "fx_rates",
  "categorization_queue",
];

// Fora do backup, com o motivo. As internas (sqlite_*, _cf_*, d1_migrations e as _restore_* da restauração) não são do schema.
export const EXCLUDED_TABLES: Readonly<Record<string, string>> = {
  app_secrets: "chaves cifradas com a chave mestra desta instalação (ADR-009)",
  passkeys: "a passkey vale só no endereço em que foi criada (ADR-010)",
  sessions: "acesso preso ao aparelho",
  push_subscriptions: "inscrição de push é por aparelho (TASK-0704)",
  webauthn_challenges: "desafios de uso único, vencem em 5 minutos",
  invites: "acesso preso ao endereço (convites, recuperação e código de primeiro acesso)",
  usage_daily: "medição desta instalação",
  categorization_pausa: "pausa da chave da IA desta instalação",
};

// Colunas que saem NULL: estão cifradas com a chave mestra desta instalação e não abririam em outra.
export const NULLED_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  pluggy_connections: ["client_id_enc", "client_secret_enc", "iv", "client_secret_iv"],
};

// Restauradas com INSERT ... ON CONFLICT DO UPDATE e nunca apagadas: passkeys e sessions apontam para members, e a
// conexão do Meu Pluggy que já existe mantém as chaves (o DO UPDATE não toca nas NULLED_COLUMNS). Valor: a chave do conflito.
// feature_flags: o "sem_ia" do assistente de configuração é desta instalação e não pode sumir na restauração.
export const UPSERT_TABLES: Readonly<Record<string, readonly string[]>> = {
  households: ["id"],
  members: ["id"],
  pluggy_connections: ["id"],
  feature_flags: ["name"],
};

export const BACKUP_PAGE_SIZE = 50;

// Prefixo das tabelas de preparo da restauração: as linhas entram nelas e só viram dados reais num lote atômico.
export const STAGE_PREFIX = "_restore_";
