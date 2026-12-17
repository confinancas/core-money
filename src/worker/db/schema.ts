import { sql } from "drizzle-orm";
import {
  type AnySQLiteColumn,
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

// Lar: um por instalação. Os percentuais são as colunas dos seis tipos de gasto planejados; investimentos é a sobra.
export const households = sqliteTable(
  "households",
  {
    id: text("id").primaryKey(),
    brand: text("brand").notNull(),
    cycleStartDay: integer("cycle_start_day").notNull().default(11),
    pctFixed: integer("pct_fixed").notNull().default(35),
    pctComfort: integer("pct_comfort").notNull().default(10),
    pctEducation: integer("pct_education").notNull().default(5),
    pctExtras: integer("pct_extras").notNull().default(5),
    pctGoals: integer("pct_goals").notNull().default(10),
    pctPleasures: integer("pct_pleasures").notNull().default(10),
    paidPlan: integer("paid_plan", { mode: "boolean" }).notNull().default(false),
    // Último horário dos geradores de notificação concluído, como "2026-11-04:manha" (TASK-0702).
    notificationsSlot: text("notifications_slot"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    check("households_brand_ck", sql`${t.brand} IN ('matrimoney', 'meumoney')`),
    check("households_cycle_start_day_ck", sql`${t.cycleStartDay} BETWEEN 1 AND 28`),
    check("households_pct_fixed_ck", sql`${t.pctFixed} BETWEEN 0 AND 100`),
    check("households_pct_comfort_ck", sql`${t.pctComfort} BETWEEN 0 AND 100`),
    check("households_pct_education_ck", sql`${t.pctEducation} BETWEEN 0 AND 100`),
    check("households_pct_extras_ck", sql`${t.pctExtras} BETWEEN 0 AND 100`),
    check("households_pct_goals_ck", sql`${t.pctGoals} BETWEEN 0 AND 100`),
    check("households_pct_pleasures_ck", sql`${t.pctPleasures} BETWEEN 0 AND 100`),
    check(
      "households_pct_sum_ck",
      sql`${t.pctFixed} + ${t.pctComfort} + ${t.pctEducation} + ${t.pctExtras} + ${t.pctGoals} + ${t.pctPleasures} <= 100`,
    ),
  ],
);

// Pessoas do lar: no máximo um titular e um cônjuge por lar (o índice único garante).
export const members = sqliteTable(
  "members",
  {
    id: text("id").primaryKey(),
    householdId: text("household_id")
      .notNull()
      .references(() => households.id),
    name: text("name").notNull(),
    email: text("email"),
    role: text("role").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    check("members_role_ck", sql`${t.role} IN ('titular', 'conjuge')`),
    uniqueIndex("members_household_role_uq").on(t.householdId, t.role),
  ],
);

// Conexões do Meu Pluggy: uma por CPF. As chaves são cifradas (ADR-003) e aceitam nulo: o backup não as leva.
// Um IV para cada cifra (reusar IV quebra o AES-GCM).
export const pluggyConnections = sqliteTable(
  "pluggy_connections",
  {
    id: text("id").primaryKey(),
    householdId: text("household_id")
      .notNull()
      .references(() => households.id),
    label: text("label").notNull(),
    cpfMasked: text("cpf_masked"),
    clientIdEnc: text("client_id_enc"),
    iv: text("iv"),
    clientSecretEnc: text("client_secret_enc"),
    clientSecretIv: text("client_secret_iv"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [uniqueIndex("pluggy_connections_household_label_uq").on(t.householdId, t.label)],
);

// Um por banco autorizado. O id é o item id do Pluggy. Desconectar mantém o histórico (disconnected_at).
export const bankItems = sqliteTable(
  "bank_items",
  {
    id: text("id").primaryKey(),
    connectionId: text("connection_id")
      .notNull()
      .references(() => pluggyConnections.id),
    institutionName: text("institution_name").notNull(),
    institutionColor: text("institution_color"),
    consentExpiresAt: text("consent_expires_at"),
    lastSyncAt: text("last_sync_at"),
    status: text("status").notNull().default("ativo"),
    disconnectedAt: text("disconnected_at"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    check("bank_items_status_ck", sql`${t.status} IN ('ativo', 'instavel', 'acao_necessaria')`),
    // Bancos de uma conexão: o limite de bancos e o status por lar (TASK-0204, R5).
    index("bank_items_connection_idx").on(t.connectionId),
  ],
);

// Histórico de atualizações. As colunas da fila (fatias, cursor, heartbeat, código do erro) são da TASK-0204.
export const syncRuns = sqliteTable(
  "sync_runs",
  {
    id: text("id").primaryKey(),
    bankItemId: text("bank_item_id")
      .notNull()
      .references(() => bankItems.id),
    kind: text("kind").notNull(),
    startedAt: text("started_at").notNull(),
    finishedAt: text("finished_at"),
    status: text("status"),
    newTransactions: integer("new_transactions").notNull().default(0),
    progressPct: integer("progress_pct").notNull().default(0),
    slicesTotal: integer("slices_total").notNull().default(0),
    slicesDone: integer("slices_done").notNull().default(0),
    retried: integer("retried").notNull().default(0),
    errorCode: text("error_code"),
    cursorJson: text("cursor_json"),
    heartbeatAt: text("heartbeat_at"),
  },
  (t) => [
    check("sync_runs_kind_ck", sql`${t.kind} IN ('historico', 'diaria', 'manual')`),
    check(
      "sync_runs_status_ck",
      sql`${t.status} IS NULL OR ${t.status} IN ('ok', 'instavel', 'repetiu', 'erro')`,
    ),
    check("sync_runs_retried_ck", sql`${t.retried} IN (0, 1)`),
    index("sync_runs_bank_item_started_idx").on(t.bankItemId, t.startedAt),
    index("sync_runs_open_idx").on(t.bankItemId, t.finishedAt),
    // Execuções abertas por heartbeat: o cron (retomar-importacoes) lê só estas (TASK-0204, R5).
    index("sync_runs_open_heartbeat_idx").on(t.heartbeatAt).where(sql`${t.finishedAt} IS NULL`),
  ],
);

// Saldo de hoje. Caixinhas vêm de /investments no Pluggy e viram contas.
export const accounts = sqliteTable(
  "accounts",
  {
    id: text("id").primaryKey(),
    bankItemId: text("bank_item_id")
      .notNull()
      .references(() => bankItems.id),
    kind: text("kind").notNull(),
    name: text("name").notNull(),
    balanceCents: integer("balance_cents").notNull(),
    overdraftUsedCents: integer("overdraft_used_cents").notNull().default(0),
    balanceAt: text("balance_at").notNull(),
  },
  (t) => [
    check("accounts_kind_ck", sql`${t.kind} IN ('corrente', 'caixinha', 'poupanca', 'outra')`),
    index("accounts_bank_item_idx").on(t.bankItemId),
  ],
);

// Cartão de crédito. O Pluggy não informa o melhor dia de compra: best_day fica nulo.
export const cards = sqliteTable("cards", {
  id: text("id").primaryKey(),
  bankItemId: text("bank_item_id")
    .notNull()
    .references(() => bankItems.id),
  last4: text("last4").notNull(),
  name: text("name").notNull(),
  limitCents: integer("limit_cents"),
  availableCents: integer("available_cents"),
  bestDay: integer("best_day"),
});

// Faturas. A aberta e as futuras são sintéticas, com id sint:<cardId>:<closes_on>.
export const bills = sqliteTable(
  "bills",
  {
    id: text("id").primaryKey(),
    cardId: text("card_id")
      .notNull()
      .references(() => cards.id),
    closesOn: text("closes_on").notNull(),
    dueOn: text("due_on"),
    amountCents: integer("amount_cents"),
    status: text("status").notNull(),
    paidOn: text("paid_on"),
    cycleKey: text("cycle_key"),
  },
  (t) => [
    check("bills_status_ck", sql`${t.status} IN ('aberta', 'fechada', 'paga', 'futura')`),
    index("bills_card_closes_idx").on(t.cardId, t.closesOn),
  ],
);

// Movimentos. Colunas do modelo de dados; as da gravação do Pluggy são as que o mapeamento preenche.
// Colunas sem FK (category_id, rule_id, fixed_*): as tabelas delas nascem em épicos seguintes.
export const transactions = sqliteTable(
  "transactions",
  {
    id: text("id").primaryKey(),
    householdId: text("household_id")
      .notNull()
      .references(() => households.id),
    externalId: text("external_id").notNull(),
    bankItemId: text("bank_item_id")
      .notNull()
      .references(() => bankItems.id),
    accountId: text("account_id").references(() => accounts.id),
    cardId: text("card_id").references(() => cards.id),
    billId: text("bill_id").references(() => bills.id),
    movement: text("movement").notNull(),
    movementOriginal: text("movement_original"),
    movementLocked: integer("movement_locked").notNull().default(0),
    occurredAt: text("occurred_at").notNull(),
    localDate: text("local_date").notNull(),
    amountCents: integer("amount_cents").notNull(),
    originalDescription: text("original_description").notNull(),
    establishmentKey: text("establishment_key"),
    customName: text("custom_name"),
    counterpartyName: text("counterparty_name"),
    counterpartyDocMasked: text("counterparty_doc_masked"),
    counterpartyBank: text("counterparty_bank"),
    pixKeyMasked: text("pix_key_masked"),
    installmentNumber: integer("installment_number"),
    installmentTotal: integer("installment_total"),
    cycleKey: text("cycle_key"),
    categoryId: text("category_id"),
    spendType: text("spend_type"),
    spendTypeSource: text("spend_type_source"),
    hidden: integer("hidden").notNull().default(0),
    hiddenReason: text("hidden_reason"),
    incomeKind: text("income_kind"),
    incomeSubtype: text("income_subtype"),
    fixedIncomeId: text("fixed_income_id"),
    cardWouldAccept: integer("card_would_accept"),
    aiCategoryId: text("ai_category_id"),
    aiIncomeKind: text("ai_income_kind"),
    aiIncomeSubtype: text("ai_income_subtype"),
    aiFixedIncomeId: text("ai_fixed_income_id"),
    aiConfidence: text("ai_confidence"),
    aiReason: text("ai_reason"),
    categorizedAt: text("categorized_at"),
    categorizedBy: text("categorized_by"),
    ruleId: text("rule_id"),
    fixedBillId: text("fixed_bill_id"),
    isBackfill: integer("is_backfill").notNull().default(0),
    providerCategory: text("provider_category"),
    providerOperationType: text("provider_operation_type"),
    lastSeenAt: text("last_seen_at").notNull(),
    removedAt: text("removed_at"),
  },
  (t) => [
    check(
      "transactions_movement_ck",
      sql`${t.movement} IN ('compra', 'estorno', 'pix_enviado', 'pix_recebido', 'ted_enviada', 'ted_recebida', 'pagamento_fatura', 'transferencia_interna', 'rendimento', 'debito', 'boleto', 'outro')`,
    ),
    check("transactions_account_xor_card_ck", sql`(${t.accountId} IS NULL) <> (${t.cardId} IS NULL)`),
    uniqueIndex("transactions_bank_item_external_uq").on(t.bankItemId, t.externalId),
    index("transactions_household_cycle_idx").on(t.householdId, t.cycleKey),
    index("transactions_household_category_cycle_idx").on(t.householdId, t.categoryId, t.cycleKey),
    index("transactions_household_categorized_idx").on(t.householdId, t.categorizedAt),
    index("transactions_household_local_date_idx").on(t.householdId, t.localDate),
    index("transactions_account_local_date_idx").on(t.accountId, t.localDate),
    index("transactions_card_local_date_idx").on(t.cardId, t.localDate),
    index("transactions_card_bill_idx").on(t.cardId, t.billId),
    index("transactions_bill_idx").on(t.billId),
    index("transactions_household_establishment_idx").on(t.householdId, t.establishmentKey),
    index("transactions_household_fixed_bill_cycle_idx").on(t.householdId, t.fixedBillId, t.cycleKey),
    // Lançamentos sem ciclo, por data: o cron de atribuir-ciclos lê só estes (TASK-0204, R1). Quando todos têm ciclo, o
    // índice fica vazio e a consulta não lê a tabela.
    index("transactions_no_cycle_local_date_idx")
      .on(t.localDate)
      .where(sql`${t.cycleKey} IS NULL AND ${t.removedAt} IS NULL`),
  ],
);

// Calendário do lar: um ciclo por linha (TASK-0801). A chave é o mês em que o ciclo começa. As colunas de número e de
// percentual são da fotografia do ciclo (TASK-0803) e ficam nulas até lá.
export const cycles = sqliteTable(
  "cycles",
  {
    householdId: text("household_id")
      .notNull()
      .references(() => households.id),
    key: text("key").notNull(),
    startsOn: text("starts_on").notNull(),
    endsOn: text("ends_on").notNull(),
    prevIncomeCents: integer("prev_income_cents"),
    spendLimitCents: integer("spend_limit_cents"),
    recurringCents: integer("recurring_cents"),
    dailyTargetCents: integer("daily_target_cents"),
    targetComputedOn: text("target_computed_on"),
    balanceClosedAt: text("balance_closed_at"),
    pctFixed: integer("pct_fixed"),
    pctComfort: integer("pct_comfort"),
    pctEducation: integer("pct_education"),
    pctExtras: integer("pct_extras"),
    pctGoals: integer("pct_goals"),
    pctPleasures: integer("pct_pleasures"),
    // Previsto em reais de cada renda fixa, congelado na fotografia do ciclo seguinte (TASK-0803): { "<id>": cents }.
    incomeSnapshotJson: text("income_snapshot_json"),
  },
  (t) => [
    primaryKey({ columns: [t.householdId, t.key] }),
    index("cycles_household_starts_idx").on(t.householdId, t.startsOn),
  ],
);

// Categorias do lar (TASK-0301). parent_id aponta para uma principal do mesmo lar (um nível só, validado na API).
// A semente de um lar sem categorias entra na primeira leitura (ids seed:<householdId>:<slug>).
export const categories = sqliteTable(
  "categories",
  {
    id: text("id").primaryKey(),
    householdId: text("household_id")
      .notNull()
      .references(() => households.id),
    name: text("name").notNull(),
    color: text("color").notNull(),
    parentId: text("parent_id").references((): AnySQLiteColumn => categories.id),
    defaultSpendType: text("default_spend_type"),
    aiHint: text("ai_hint"),
    sort: integer("sort").notNull().default(0),
    archivedAt: text("archived_at"),
  },
  (t) => [
    index("categories_household_archived_idx").on(t.householdId, t.archivedAt),
    index("categories_household_parent_idx").on(t.householdId, t.parentId),
  ],
);

// Regras (TASK-0302): a correção do casal vira regra por alvo (estabelecimento ou destinatário). No máximo uma regra
// ativa por alvo: o índice único parcial garante, inclusive em duas requisições juntas. Quando uma nova nasce, a ativa
// do mesmo alvo recebe disabled_at no mesmo lote. set_* sem FK: as tabelas de fixed_incomes ainda não existem.
export const rules = sqliteTable(
  "rules",
  {
    id: text("id").primaryKey(),
    householdId: text("household_id")
      .notNull()
      .references(() => households.id),
    scope: text("scope").notNull(),
    matchValue: text("match_value").notNull(),
    setCustomName: text("set_custom_name"),
    setCategoryId: text("set_category_id"),
    setSpendType: text("set_spend_type"),
    setIncomeKind: text("set_income_kind"),
    setIncomeSubtype: text("set_income_subtype"),
    setFixedIncomeId: text("set_fixed_income_id"),
    setMovement: text("set_movement"),
    createdFrom: text("created_from").notNull(),
    createdBy: text("created_by").references(() => members.id),
    createdAt: text("created_at").notNull(),
    disabledAt: text("disabled_at"),
  },
  (t) => [
    check(
      "rules_scope_ck",
      sql`${t.scope} IN ('estabelecimento', 'destinatario', 'remetente', 'conta_destino')`,
    ),
    check(
      "rules_created_from_ck",
      sql`${t.createdFrom} IN ('aplicar_todas', 'lembrar', 'confirmacao', 'manual')`,
    ),
    check(
      "rules_spend_type_ck",
      sql`${t.setSpendType} IS NULL OR ${t.setSpendType} IN ('fixos', 'conforto', 'educacao', 'extras', 'prazeres', 'metas', 'investimentos')`,
    ),
    check("rules_movement_ck", sql`${t.setMovement} IS NULL OR ${t.setMovement} = 'pagamento_fatura'`),
    uniqueIndex("rules_active_match")
      .on(t.householdId, t.scope, t.matchValue)
      .where(sql`${t.disabledAt} IS NULL`),
  ],
);

// Regras automáticas de tipo de gasto (TASK-0802): a conta destino da corretora (vira Investimentos) e a caixinha de
// reserva (vira Metas). match_value é o texto normalizado (3 a 60 caracteres); várias por tipo.
export const automaticRules = sqliteTable(
  "automatic_rules",
  {
    id: text("id").primaryKey(),
    householdId: text("household_id")
      .notNull()
      .references(() => households.id),
    kind: text("kind").notNull(),
    matchValue: text("match_value").notNull(),
    createdBy: text("created_by").references(() => members.id),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    check("automatic_rules_kind_ck", sql`${t.kind} IN ('corretora', 'caixinha')`),
    check("automatic_rules_match_ck", sql`length(${t.matchValue}) BETWEEN 3 AND 60`),
    index("automatic_rules_household_kind_idx").on(t.householdId, t.kind),
  ],
);

// Documento de regras da IA (TASK-0302 cria a tabela; a TASK-0305 edita o texto). Uma linha por lar.
export const aiRulesDocument = sqliteTable("ai_rules_document", {
  householdId: text("household_id")
    .primaryKey()
    .references(() => households.id),
  text: text("text").notNull().default(""),
  updatedAt: text("updated_at"),
});

// Convites, recuperações e o código de primeiro acesso (TASK-0101). Só o hash do código ou do token fica aqui.
// O primeiro_acesso não tem lar ainda (household_id nulo) e não expira: vale até ser usado ou substituído.
export const invites = sqliteTable(
  "invites",
  {
    id: text("id").primaryKey(),
    householdId: text("household_id").references(() => households.id),
    kind: text("kind").notNull(),
    tokenHash: text("token_hash").notNull(),
    memberId: text("member_id").references(() => members.id),
    inviteeName: text("invitee_name"),
    inviteeEmail: text("invitee_email"),
    createdBy: text("created_by").references(() => members.id),
    createdAt: text("created_at").notNull(),
    expiresAt: text("expires_at"),
    usedAt: text("used_at"),
    cancelledAt: text("cancelled_at"),
  },
  (t) => [
    check("invites_kind_ck", sql`${t.kind} IN ('conjuge', 'recuperacao', 'primeiro_acesso')`),
    uniqueIndex("invites_token_hash_uq").on(t.tokenHash),
    index("invites_kind_used_idx").on(t.kind, t.usedAt),
  ],
);

// Segredos das integrações (chave da IA, voz, agregador), cifrados com a chave mestra (ADR-003 e ADR-004).
// Só o texto cifrado e o IV ficam aqui; a chave mestra é o secret MASTER_KEY do Worker.
export const appSecrets = sqliteTable("app_secrets", {
  name: text("name").primaryKey(),
  ciphertext: text("ciphertext").notNull(),
  iv: text("iv").notNull(),
  updatedAt: text("updated_at").notNull(),
});

// Liga/desliga das funções opcionais (TASK-0102). Sem linha, vale o padrão de cada função.
export const featureFlags = sqliteTable(
  "feature_flags",
  {
    name: text("name").primaryKey(),
    enabled: integer("enabled").notNull(),
  },
  (t) => [check("feature_flags_enabled_ck", sql`${t.enabled} IN (0, 1)`)],
);

// Passkeys (TASK-0103): um "aparelho" = uma passkey (ADR-010). O id é o credential id (base64url).
export const passkeys = sqliteTable(
  "passkeys",
  {
    id: text("id").primaryKey(),
    memberId: text("member_id")
      .notNull()
      .references(() => members.id),
    publicKey: text("public_key").notNull(),
    counter: integer("counter").notNull(),
    transports: text("transports"),
    deviceName: text("device_name").notNull(),
    addedVia: text("added_via").notNull(),
    createdAt: text("created_at").notNull(),
    lastUsedAt: text("last_used_at"),
  },
  (t) => [
    check("passkeys_added_via_ck", sql`${t.addedVia} IN ('cadastro', 'convite', 'aparelho', 'recuperacao')`),
    index("passkeys_member_idx").on(t.memberId),
  ],
);

// Sessões ligadas ao aparelho (TASK-0103 cria; a TASK-0104 usa). O banco guarda só o sha256 do token.
export const sessions = sqliteTable(
  "sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    memberId: text("member_id")
      .notNull()
      .references(() => members.id),
    passkeyId: text("passkey_id")
      .notNull()
      .references(() => passkeys.id),
    createdAt: text("created_at").notNull(),
    lastSeenAt: text("last_seen_at").notNull(),
    expiresAt: text("expires_at").notNull(),
    noticesSeenAt: text("notices_seen_at"),
  },
  (t) => [index("sessions_passkey_idx").on(t.passkeyId), index("sessions_member_idx").on(t.memberId)],
);

// Desafios do WebAuthn: uso único, 5 minutos. member_id não tem FK: no cadastro, é o id do membro que ainda vai ser criado.
export const webauthnChallenges = sqliteTable(
  "webauthn_challenges",
  {
    id: text("id").primaryKey(),
    challenge: text("challenge").notNull(),
    memberId: text("member_id"),
    purpose: text("purpose").notNull(),
    expiresAt: text("expires_at").notNull(),
  },
  (t) => [
    check(
      "webauthn_challenges_purpose_ck",
      sql`${t.purpose} IN ('cadastro', 'login', 'convite', 'aparelho', 'recuperacao', 'reivindicar')`,
    ),
  ],
);

// Uso do dia do app, em UTC (TASK-0109, ADR-008): uma linha por dia. O D1 é um por instalação, então não há lar aqui.
// requests, rows_read e rows_written somam o que o medidor conta; size_bytes é o último tamanho medido (não é diário).
export const usageDaily = sqliteTable("usage_daily", {
  day: text("day").primaryKey(),
  requests: integer("requests").notNull().default(0),
  rowsRead: integer("rows_read").notNull().default(0),
  rowsWritten: integer("rows_written").notNull().default(0),
  sizeBytes: integer("size_bytes").notNull().default(0),
});

// Rendas fixas (TASK-0901): salários e outras entradas com dia certo. Dinheiro em centavos na moeda (US$ 2.000,00 =
// 200000). Excluir arquiva (archived_at): a renda sai da lista e do previsto, e o que já foi recebido fica no histórico.
// kept_usd_is_investment vale só no dólar: o banco guarda 0 quando a moeda é real.
export const fixedIncomes = sqliteTable(
  "fixed_incomes",
  {
    id: text("id").primaryKey(),
    householdId: text("household_id")
      .notNull()
      .references(() => households.id),
    name: text("name").notNull(),
    currency: text("currency").notNull(),
    amountCents: integer("amount_cents").notNull(),
    usualDay: integer("usual_day").notNull(),
    arrival: text("arrival").notNull(),
    statementText: text("statement_text"),
    keptUsdIsInvestment: integer("kept_usd_is_investment").notNull().default(1),
    // O que desta renda vale no limite do ciclo seguinte (TASK-0219): ultimo, media3 ou media12 (validado na API).
    limitBasis: text("limit_basis").notNull().default("media3"),
    archivedAt: text("archived_at"),
  },
  (t) => [
    check("fixed_incomes_currency_ck", sql`${t.currency} IN ('BRL', 'USD')`),
    check("fixed_incomes_amount_ck", sql`${t.amountCents} BETWEEN 1 AND 10000000000`),
    check("fixed_incomes_usual_day_ck", sql`${t.usualDay} BETWEEN 1 AND 31`),
    check("fixed_incomes_arrival_ck", sql`${t.arrival} IN ('auto', 'partes', 'manual')`),
    check("fixed_incomes_kept_ck", sql`${t.keptUsdIsInvestment} IN (0, 1)`),
    index("fixed_incomes_household_archived_idx").on(t.householdId, t.archivedAt),
  ],
);

// Central de notificações (TASK-0701). "Lida" vale para o lar inteiro: read_at guarda a primeira leitura, e nulo é não
// lida. O índice parcial de não lidas é o do contador do sino. Os tipos são os 11 do catálogo (src/shared/notifications).
export const notifications = sqliteTable(
  "notifications",
  {
    id: text("id").primaryKey(),
    householdId: text("household_id")
      .notNull()
      .references(() => households.id),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    link: text("link").notNull(),
    dedupeKey: text("dedupe_key").notNull(),
    createdAt: text("created_at").notNull(),
    readAt: text("read_at"),
    // Nulo = ainda não enviada por push (TASK-0704).
    pushedAt: text("pushed_at"),
  },
  (t) => [
    check(
      "notifications_kind_ck",
      sql`${t.kind} IN ('pendencias', 'insight', 'negativo', 'meta_dia', 'vencimento', 'balanco', 'consentimento', 'pix_recebido', 'fatura_paga', 'renda_dolar', 'aviso_ia')`,
    ),
    uniqueIndex("notifications_household_dedupe_uq").on(t.householdId, t.dedupeKey),
    index("notifications_household_created_idx").on(t.householdId, t.createdAt),
    index("notifications_household_unread_idx").on(t.householdId).where(sql`${t.readAt} IS NULL`),
    // Os envios por push varrem só as sem push e recentes (TASK-0704).
    index("notifications_unpushed_idx").on(t.createdAt).where(sql`${t.pushedAt} IS NULL`),
  ],
);

// Avisos combinados com a assistente (TASK-0702 cria; a TASK-0504 grava e responde). enabled = 1 só em status 'ativo'.
export const alerts = sqliteTable(
  "alerts",
  {
    id: text("id").primaryKey(),
    householdId: text("household_id")
      .notNull()
      .references(() => households.id),
    kind: text("kind").notNull(),
    threshold: integer("threshold").notNull(),
    enabled: integer("enabled").notNull().default(0),
    createdBy: text("created_by").notNull(),
    status: text("status").notNull().default("proposto"),
    createdAt: text("created_at").notNull(),
    answeredAt: text("answered_at"),
    answeredBy: text("answered_by"),
  },
  (t) => [
    check("alerts_kind_ck", sql`${t.kind} IN ('limite_pct')`),
    check("alerts_enabled_ck", sql`${t.enabled} IN (0, 1)`),
    check("alerts_created_by_ck", sql`${t.createdBy} IN ('ia', 'member')`),
    check("alerts_status_ck", sql`${t.status} IN ('proposto', 'ativo', 'recusado', 'desligado')`),
    index("alerts_household_status_idx").on(t.householdId, t.status),
  ],
);

// Preferências por tipo (TASK-0701): sem linha = ligado. A chave é o lar e o tipo.
export const notificationPrefs = sqliteTable(
  "notification_prefs",
  {
    householdId: text("household_id")
      .notNull()
      .references(() => households.id),
    kind: text("kind").notNull(),
    enabled: integer("enabled", { mode: "boolean" }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.householdId, t.kind] }),
    check("notification_prefs_enabled_ck", sql`${t.enabled} IN (0, 1)`),
  ],
);

// Recebimentos de uma renda fixa (TASK-0902): cada parte que chega é uma linha. transaction_id nulo é o recebimento
// lançado à mão; com transação, é o que o extrato (ou a classificação do Pix recebido) casou. Uma transação é parte
// de no máximo uma renda (índice único parcial). amount_cents está sempre em reais: é o que entrou na conta. A
// cotação (fx_rate, × 10.000) e o dia dela (fx_date) são os do dia de referência da renda no ciclo.
export const fixedIncomeReceipts = sqliteTable(
  "fixed_income_receipts",
  {
    id: text("id").primaryKey(),
    fixedIncomeId: text("fixed_income_id")
      .notNull()
      .references(() => fixedIncomes.id),
    cycleKey: text("cycle_key").notNull(),
    transactionId: text("transaction_id").references(() => transactions.id),
    amountCents: integer("amount_cents").notNull(),
    // Parte do valor que é extra (13º, PLR): conta na renda do ciclo, fora do limite do ciclo seguinte (TASK-0219).
    extraCents: integer("extra_cents").notNull().default(0),
    receivedOn: text("received_on").notNull(),
    fxRate: integer("fx_rate"),
    fxDate: text("fx_date"),
    confirmedBy: text("confirmed_by").notNull(),
  },
  (t) => [
    check("fixed_income_receipts_amount_ck", sql`${t.amountCents} >= 0`),
    uniqueIndex("fixed_income_receipts_transaction_uq")
      .on(t.transactionId)
      .where(sql`${t.transactionId} IS NOT NULL`),
    index("fixed_income_receipts_income_cycle_idx").on(t.fixedIncomeId, t.cycleKey),
  ],
);

// Contas fixas (TASK-0406). Nasce de marcar um pagamento real ou de um cadastro à mão; a chave (match_scope e match_value,
// as mesmas das regras) reconhece os próximos. Só uma conta ativa por chave. amount_cents é o último valor pago ou a estimativa.
export const fixedBills = sqliteTable(
  "fixed_bills",
  {
    id: text("id").primaryKey(),
    householdId: text("household_id")
      .notNull()
      .references(() => households.id),
    name: text("name").notNull(),
    amountCents: integer("amount_cents").notNull(),
    dueDay: integer("due_day"),
    paymentMethod: text("payment_method").notNull(),
    source: text("source").notNull(),
    matchScope: text("match_scope"),
    matchValue: text("match_value"),
    categoryId: text("category_id"),
    spendType: text("spend_type"),
    remind3Days: integer("remind_3_days").notNull().default(0),
    archivedAt: text("archived_at"),
  },
  (t) => [
    check("fixed_bills_payment_method_ck", sql`${t.paymentMethod} IN ('boleto', 'pix', 'debito', 'cartao')`),
    check("fixed_bills_source_ck", sql`${t.source} IN ('marcada', 'manual')`),
    uniqueIndex("fixed_bills_active_match_uq")
      .on(t.householdId, t.matchScope, t.matchValue)
      .where(sql`${t.archivedAt} IS NULL AND ${t.matchValue} IS NOT NULL`),
    index("fixed_bills_household_idx").on(t.householdId, t.archivedAt),
  ],
);

// Uma ocorrência por conta e ciclo (índice único). expected_cents é a previsão (o que foi pago no ciclo anterior); o valor
// real é a soma das transações ligadas.
export const fixedBillOccurrences = sqliteTable(
  "fixed_bill_occurrences",
  {
    id: text("id").primaryKey(),
    fixedBillId: text("fixed_bill_id")
      .notNull()
      .references(() => fixedBills.id),
    cycleKey: text("cycle_key").notNull(),
    dueOn: text("due_on"),
    expectedCents: integer("expected_cents").notNull(),
    paidTransactionId: text("paid_transaction_id"),
    paidOn: text("paid_on"),
    status: text("status").notNull(),
  },
  (t) => [
    check("fixed_bill_occurrences_status_ck", sql`${t.status} IN ('pendente', 'paga', 'dispensada')`),
    uniqueIndex("fixed_bill_occurrences_bill_cycle_uq").on(t.fixedBillId, t.cycleKey),
    index("fixed_bill_occurrences_cycle_idx").on(t.cycleKey, t.status),
  ],
);

// Cotação de referência (TASK-0902): global, a cotação é pública e não é dado do lar. rate é × 10.000 (5,4212 vira
// 54212). A fonte é o Banco Central (PTAX de venda), lida pela BrasilAPI.
export const fxRates = sqliteTable(
  "fx_rates",
  {
    currency: text("currency").notNull(),
    date: text("date").notNull(),
    rate: integer("rate").notNull(),
    source: text("source").notNull(),
  },
  (t) => [primaryKey({ columns: [t.currency, t.date] }), check("fx_rates_rate_ck", sql`${t.rate} > 0`)],
);

// Fila da categorização pela IA (TASK-0303). Sem FK: o cron tira da fila o que sumiu, foi removido ou já foi resolvido.
// last_error guarda o motivo da última falha (recusa, max_tokens, saida_invalida, sem_resposta, indisponivel, chave...).
export const categorizationQueue = sqliteTable(
  "categorization_queue",
  {
    transactionId: text("transaction_id").primaryKey(),
    enqueuedAt: text("enqueued_at").notNull(),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
  },
  (t) => [index("categorization_queue_attempts_idx").on(t.attempts, t.enqueuedAt)],
);

// Pausa da fatia da categorização (TASK-0303, rodada 1): depois de um erro de provedor (fora ou chave recusada), a fatia
// não chama a IA até este instante. Uma linha só, pelo nome do segredo que a IA usa.
export const categorizationPausa = sqliteTable("categorization_pausa", {
  name: text("name").primaryKey(),
  pausarAte: text("pausar_ate").notNull(),
});

// Insights (TASK-0401 cria a tabela; a 0703 e a 1002 a alteram). O texto da IA vem de fora; os números são de código.
// text é nulo enquanto o lote está pendente (TASK-0703). Um insight por (lar, tipo, dia).
export const insights = sqliteTable(
  "insights",
  {
    id: text("id").primaryKey(),
    householdId: text("household_id")
      .notNull()
      .references(() => households.id),
    kind: text("kind").notNull(),
    cycleKey: text("cycle_key").notNull(),
    localDate: text("local_date").notNull(),
    text: text("text"),
    dataJson: text("data_json"),
    status: text("status").notNull().default("pronto"),
    batchId: text("batch_id"),
    alert: integer("alert").notNull().default(0),
    notifiedAt: text("notified_at"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    check("insights_kind_ck", sql`${t.kind} IN ('dia', 'mes')`),
    check("insights_status_ck", sql`${t.status} IN ('pendente', 'pronto', 'modelo')`),
    uniqueIndex("insights_household_kind_date_idx").on(t.householdId, t.kind, t.localDate),
    index("insights_household_kind_cycle_idx").on(t.householdId, t.kind, t.cycleKey),
  ],
);

// Inscrições de push por aparelho (TASK-0704). O endpoint tem o token do serviço de push: nunca vai para log.
export const pushSubscriptions = sqliteTable(
  "push_subscriptions",
  {
    id: text("id").primaryKey(),
    memberId: text("member_id")
      .notNull()
      .references(() => members.id),
    endpoint: text("endpoint").notNull(),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("push_subscriptions_endpoint_uq").on(t.endpoint),
    index("push_subscriptions_member_idx").on(t.memberId, t.createdAt),
  ],
);

// Lotes da Batch API dos resumos do mês (TASK-1002): um por (lar, finalidade, ciclo). Guarda os números enviados, para
// validar o texto contra o que foi mandado. `error` é só um código (nunca texto do casal nem da API).
export const aiBatches = sqliteTable(
  "ai_batches",
  {
    id: text("id").primaryKey(),
    householdId: text("household_id")
      .notNull()
      .references(() => households.id),
    purpose: text("purpose").notNull(),
    cycleKey: text("cycle_key").notNull(),
    batchId: text("batch_id"),
    status: text("status").notNull(),
    attempts: integer("attempts").notNull().default(0),
    error: text("error"),
    numbersJson: text("numbers_json"),
    submittedAt: text("submitted_at"),
    endedAt: text("ended_at"),
  },
  (t) => [
    check("ai_batches_purpose_ck", sql`${t.purpose} IN ('resumo_mes')`),
    check("ai_batches_status_ck", sql`${t.status} IN ('enviado', 'ok', 'erro', 'vazio')`),
    uniqueIndex("ai_batches_household_purpose_cycle_idx").on(t.householdId, t.purpose, t.cycleKey),
  ],
);
