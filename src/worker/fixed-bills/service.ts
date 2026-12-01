import type { ContaFixa, CorpoDaConta, RespostaDaMarca } from "../../shared/api/fixed-bills";
import { type Ciclo, cycleForDate } from "../../shared/cycle";
import { dueDateForCycle } from "../../shared/fixed-bills/due-date";
import {
  billFromTransaction,
  type EscopoDaConta,
  MOVIMENTOS_DA_CONTA,
  matchTargetFor,
  type PagoNoCicloAnterior,
  projectedCents,
} from "../../shared/fixed-bills/from-transaction";
import { COUNTERPARTY_KEY_SQL } from "../../shared/rule-match";
import { todayInSaoPaulo } from "../../shared/sao-paulo-date";
import type { SpendType } from "../../shared/spend-types";
import { ensureCalendar, loadCalendar } from "../cycle/calendar";
import { COUNTS_SQL } from "../cycle/predicates";
import type { Db } from "../db/client";

// Contas fixas (TASK-0406). Toda leitura e escrita filtra pelo lar. As escritas de cada operação vão num db.batch(); a
// leitura antes dele é de um número fixo de consultas. Listas de ids entram por json_each (um parâmetro).

export { projectedCents };

export const listaDeMovimentos = (escopo: EscopoDaConta): string =>
  `(${MOVIMENTOS_DA_CONTA[escopo].map((movimento) => `'${movimento}'`).join(", ")})`;

// A chave de cada escopo, como as regras a leem (alias t da transactions).
export const chaveDoEscopo = (escopo: EscopoDaConta): string =>
  escopo === "estabelecimento" ? "t.establishment_key" : COUNTERPARTY_KEY_SQL;

const ESCOPOS: readonly EscopoDaConta[] = ["estabelecimento", "destinatario"];

type LinhaDaConta = {
  id: string;
  name: string;
  amount_cents: number;
  due_day: number | null;
  payment_method: ContaFixa["paymentMethod"];
  source: ContaFixa["source"];
  match_scope: EscopoDaConta | null;
  match_value: string | null;
  category_id: string | null;
  category_name: string | null;
  spend_type: SpendType | null;
  remind_3_days: number;
};

const COLUNAS = `b.id AS id, b.name AS name, b.amount_cents AS amount_cents, b.due_day AS due_day,
  b.payment_method AS payment_method, b.source AS source, b.match_scope AS match_scope, b.match_value AS match_value,
  b.category_id AS category_id, c.name AS category_name, b.spend_type AS spend_type, b.remind_3_days AS remind_3_days`;

const SQL_CONTAS = `SELECT ${COLUNAS} FROM fixed_bills AS b
  LEFT JOIN categories AS c ON c.id = b.category_id AND c.household_id = b.household_id
  WHERE b.household_id = ? AND b.archived_at IS NULL`;

// O rótulo do que a conta reconhece: o estabelecimento, ou o nome do destinatário (sem o documento).
const rotuloDaChave = (escopo: EscopoDaConta | null, valor: string | null): string | null =>
  valor === null ? null : escopo === "destinatario" ? (valor.split("|")[0] ?? valor) : valor;

const paraConta = (linha: LinhaDaConta): ContaFixa => ({
  id: linha.id,
  name: linha.name,
  amountCents: linha.amount_cents,
  dueDay: linha.due_day,
  paymentMethod: linha.payment_method,
  source: linha.source,
  matchLabel: rotuloDaChave(linha.match_scope, linha.match_value),
  category:
    linha.category_id !== null && linha.category_name !== null
      ? { id: linha.category_id, name: linha.category_name }
      : null,
  spendType: linha.spend_type,
  remind3Days: linha.remind_3_days === 1,
});

export async function listFixedBills(db: Db, householdId: string): Promise<ContaFixa[]> {
  const lidas = await db.$client.prepare(`${SQL_CONTAS} ORDER BY b.name, b.id`).bind(householdId).all();
  return (lidas.results as LinhaDaConta[]).map(paraConta);
}

export async function getFixedBill(db: Db, householdId: string, id: string): Promise<ContaFixa | null> {
  const linha = await db.$client
    .prepare(`${SQL_CONTAS} AND b.id = ?`)
    .bind(householdId, id)
    .first<LinhaDaConta>();
  return linha === null ? null : paraConta(linha);
}

// O ciclo que contém hoje (São Paulo). Cria o calendário se ainda não cobre.
export async function currentCycle(db: Db, householdId: string, agora: Date | string): Promise<Ciclo> {
  const hoje = todayInSaoPaulo(agora);
  const achado = cycleForDate(hoje, await loadCalendar(db, householdId));
  if (achado !== null) return achado;
  await ensureCalendar(db, householdId, hoje, hoje);
  const criado = cycleForDate(hoje, await loadCalendar(db, householdId));
  if (criado === null) throw new Error("sem ciclo para hoje");
  return criado;
}

const dueOn = (dueDay: number | null, ciclo: Ciclo): string | null =>
  dueDay === null ? null : dueDateForCycle(dueDay, ciclo);

export async function categoriaAtiva(db: Db, householdId: string, categoryId: string): Promise<boolean> {
  const linha = await db.$client
    .prepare("SELECT id FROM categories WHERE id = ? AND household_id = ? AND archived_at IS NULL")
    .bind(categoryId, householdId)
    .first();
  return linha !== null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Ocorrências
// ---------------------------------------------------------------------------------------------------------------------

export type EntradaDeOcorrenciaPaga = {
  // conta
  b: string;
  // ciclo
  k: string;
  // vencimento
  d: string | null;
  // esperado
  e: number;
  // transação mais recente do ciclo
  t: string;
  // data dela
  o: string;
};

// Cada ciclo ganha ocorrência paga: nova, ou a que já existia (também a dispensada) passa a paga, com a transação.
export function upsertPaidOccurrencesStmt(
  db: Db,
  entradas: readonly EntradaDeOcorrenciaPaga[],
): D1PreparedStatement {
  return db.$client
    .prepare(
      `INSERT INTO fixed_bill_occurrences (id, fixed_bill_id, cycle_key, due_on, expected_cents, paid_transaction_id, paid_on, status)
       SELECT lower(hex(randomblob(16))), json_extract(j.value, '$.b'), json_extract(j.value, '$.k'),
         json_extract(j.value, '$.d'), json_extract(j.value, '$.e'), json_extract(j.value, '$.t'),
         json_extract(j.value, '$.o'), 'paga'
       FROM json_each(?) AS j
       WHERE EXISTS (SELECT 1 FROM transactions AS t WHERE t.id = json_extract(j.value, '$.t')
           AND t.fixed_bill_id = json_extract(j.value, '$.b'))
         AND EXISTS (SELECT 1 FROM fixed_bills AS b WHERE b.id = json_extract(j.value, '$.b') AND b.archived_at IS NULL)
       ON CONFLICT (fixed_bill_id, cycle_key) DO UPDATE SET status = 'paga',
         paid_transaction_id = CASE WHEN fixed_bill_occurrences.paid_on IS NOT NULL AND fixed_bill_occurrences.status = 'paga'
           AND fixed_bill_occurrences.paid_on > excluded.paid_on THEN fixed_bill_occurrences.paid_transaction_id ELSE excluded.paid_transaction_id END,
         paid_on = CASE WHEN fixed_bill_occurrences.paid_on IS NOT NULL AND fixed_bill_occurrences.status = 'paga'
           AND fixed_bill_occurrences.paid_on > excluded.paid_on THEN fixed_bill_occurrences.paid_on ELSE excluded.paid_on END`,
    )
    .bind(JSON.stringify(entradas));
}

type LinhaParaOcorrencia = {
  id: string;
  amount_cents: number;
  due_day: number | null;
  linked: number;
  manual: number;
  atual: string | null;
};

// Uma ocorrência por conta ativa no ciclo, com a previsão do ciclo anterior. Idempotente (índice único). Se uma
// transação já ligada cai neste ciclo, a ocorrência nasce paga. Devolve as que criou (a TASK-0803 soma a previsão sem ler de novo).
export async function ensureOccurrences(
  db: Db,
  householdId: string,
  ciclo: Ciclo,
): Promise<{ fixedBillId: string; expectedCents: number }[]> {
  const lidas = await db.$client
    .prepare(
      `WITH prev AS (SELECT key FROM cycles WHERE household_id = ? AND ends_on < ? ORDER BY starts_on DESC LIMIT 1)
       SELECT b.id AS id, b.amount_cents AS amount_cents, b.due_day AS due_day,
         COALESCE((SELECT -SUM(t.amount_cents) FROM transactions AS t WHERE t.household_id = b.household_id
           AND t.fixed_bill_id = b.id AND t.cycle_key = (SELECT key FROM prev) AND ${COUNTS_SQL}), 0) AS linked,
         COALESCE((SELECT o.expected_cents FROM fixed_bill_occurrences AS o WHERE o.fixed_bill_id = b.id
           AND o.cycle_key = (SELECT key FROM prev) AND o.status = 'paga' AND o.paid_transaction_id IS NULL), 0) AS manual,
         (SELECT t.local_date || '|' || t.id FROM transactions AS t WHERE t.household_id = b.household_id
           AND t.fixed_bill_id = b.id AND t.cycle_key = ? AND ${COUNTS_SQL}
           ORDER BY t.local_date DESC, t.id DESC LIMIT 1) AS atual
       FROM fixed_bills AS b
       WHERE b.household_id = ? AND b.archived_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM fixed_bill_occurrences AS o WHERE o.fixed_bill_id = b.id AND o.cycle_key = ?)`,
    )
    .bind(householdId, ciclo.startsOn, ciclo.key, householdId, ciclo.key)
    .all();
  const linhas = lidas.results as LinhaParaOcorrencia[];
  if (linhas.length === 0) return [];
  const previstos = linhas.map((linha) =>
    projectedCents(linha.amount_cents, {
      linkedCents: linha.linked,
      paidWithoutTransactionCents: linha.manual,
    }),
  );
  await db.$client.batch(
    linhas.map((linha, i) => {
      const esperado = previstos[i] as number;
      const [paidOn, paidTx] =
        linha.atual === null ? [null, null] : (linha.atual.split("|") as [string, string]);
      return db.$client
        .prepare(
          `INSERT OR IGNORE INTO fixed_bill_occurrences (id, fixed_bill_id, cycle_key, due_on, expected_cents, paid_transaction_id, paid_on, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          crypto.randomUUID(),
          linha.id,
          ciclo.key,
          dueOn(linha.due_day, ciclo),
          esperado,
          paidTx,
          paidOn,
          paidTx === null ? "pendente" : "paga",
        );
    }),
  );
  return linhas.map((linha, i) => ({ fixedBillId: linha.id, expectedCents: previstos[i] as number }));
}

// Usadas pela TASK-0405 (marcar à mão). Sem transação: o pagamento é "dado como feito". Só valem para a ocorrência de uma conta do lar.
export async function setOccurrencePaid(
  db: Db,
  householdId: string,
  occurrenceId: string,
  paidOn: string,
): Promise<void> {
  await db.$client
    .prepare(
      "UPDATE fixed_bill_occurrences SET status = 'paga', paid_on = ?, paid_transaction_id = NULL WHERE id = ? AND EXISTS (SELECT 1 FROM fixed_bills AS b WHERE b.id = fixed_bill_occurrences.fixed_bill_id AND b.household_id = ?)",
    )
    .bind(paidOn, occurrenceId, householdId)
    .run();
}

export async function setOccurrencePending(db: Db, householdId: string, occurrenceId: string): Promise<void> {
  await db.$client
    .prepare(
      "UPDATE fixed_bill_occurrences SET status = 'pendente', paid_on = NULL, paid_transaction_id = NULL WHERE id = ? AND EXISTS (SELECT 1 FROM fixed_bills AS b WHERE b.id = fixed_bill_occurrences.fixed_bill_id AND b.household_id = ?)",
    )
    .bind(occurrenceId, householdId)
    .run();
}

export async function setOccurrenceSkipped(db: Db, householdId: string, occurrenceId: string): Promise<void> {
  await db.$client
    .prepare(
      "UPDATE fixed_bill_occurrences SET status = 'dispensada', paid_on = NULL, paid_transaction_id = NULL WHERE id = ? AND EXISTS (SELECT 1 FROM fixed_bills AS b WHERE b.id = fixed_bill_occurrences.fixed_bill_id AND b.household_id = ?)",
    )
    .bind(occurrenceId, householdId)
    .run();
}

// ---------------------------------------------------------------------------------------------------------------------
// Cadastro à mão
// ---------------------------------------------------------------------------------------------------------------------

export type ResultadoDeCadastro =
  | {
      tipo: "ok";
      fixedBill: ContaFixa;
      occurrence: { cycleKey: string; dueOn: string | null; expectedCents: number; status: "pendente" };
    }
  | { tipo: "recusada"; field: keyof CorpoDaConta; message: string }
  | { tipo: "nao_encontrada" };

const CATEGORIA_INVALIDA = {
  tipo: "recusada",
  field: "categoryId",
  message: "Escolha uma categoria.",
} as const;

export async function createFixedBill(
  db: Db,
  entrada: { householdId: string; dados: CorpoDaConta; ciclo: Ciclo },
): Promise<ResultadoDeCadastro> {
  const { householdId, dados, ciclo } = entrada;
  if (dados.categoryId !== null && !(await categoriaAtiva(db, householdId, dados.categoryId)))
    return CATEGORIA_INVALIDA;
  const id = crypto.randomUUID();
  const vencimento = dueOn(dados.dueDay, ciclo);
  await db.$client.batch([
    db.$client
      .prepare(
        `INSERT INTO fixed_bills (id, household_id, name, amount_cents, due_day, payment_method, source, category_id, spend_type, remind_3_days)
         VALUES (?, ?, ?, ?, ?, ?, 'manual', ?, ?, ?)`,
      )
      .bind(
        id,
        householdId,
        dados.name,
        dados.amountCents,
        dados.dueDay,
        dados.paymentMethod,
        dados.categoryId,
        dados.spendType,
        dados.remind3Days ? 1 : 0,
      ),
    db.$client
      .prepare(
        `INSERT INTO fixed_bill_occurrences (id, fixed_bill_id, cycle_key, due_on, expected_cents, status)
         VALUES (?, ?, ?, ?, ?, 'pendente')`,
      )
      .bind(crypto.randomUUID(), id, ciclo.key, vencimento, dados.amountCents),
  ]);
  const criada = await getFixedBill(db, householdId, id);
  if (criada === null) throw new Error("conta fixa não encontrada depois de criar");
  return {
    tipo: "ok",
    fixedBill: criada,
    occurrence: {
      cycleKey: ciclo.key,
      dueOn: vencimento,
      expectedCents: dados.amountCents,
      status: "pendente",
    },
  };
}

export const corpoDaContaAtual = (conta: ContaFixa): CorpoDaConta => ({
  name: conta.name,
  amountCents: conta.amountCents,
  dueDay: conta.dueDay,
  paymentMethod: conta.paymentMethod,
  categoryId: conta.category?.id ?? null,
  spendType: conta.spendType,
  remind3Days: conta.remind3Days,
});

// PATCH: grava os campos e refaz o vencimento da ocorrência pendente do ciclo atual. A conta arquivada não volta: as
// duas escritas só valem se ela continua ativa (a última gravação vale, sem ocorrência pendente de conta arquivada).
export async function updateFixedBill(
  db: Db,
  entrada: { householdId: string; id: string; dados: CorpoDaConta; ciclo: Ciclo },
): Promise<ResultadoDeCadastro | { tipo: "ok"; fixedBill: ContaFixa }> {
  const { householdId, id, dados, ciclo } = entrada;
  if (dados.categoryId !== null && !(await categoriaAtiva(db, householdId, dados.categoryId)))
    return CATEGORIA_INVALIDA;
  const ativa =
    "EXISTS (SELECT 1 FROM fixed_bills WHERE id = ? AND household_id = ? AND archived_at IS NULL)";
  await db.$client.batch([
    db.$client
      .prepare(
        `UPDATE fixed_bills SET name = ?, amount_cents = ?, due_day = ?, payment_method = ?, category_id = ?, spend_type = ?,
           remind_3_days = ? WHERE id = ? AND household_id = ? AND archived_at IS NULL`,
      )
      .bind(
        dados.name,
        dados.amountCents,
        dados.dueDay,
        dados.paymentMethod,
        dados.categoryId,
        dados.spendType,
        dados.remind3Days ? 1 : 0,
        id,
        householdId,
      ),
    db.$client
      .prepare(
        `UPDATE fixed_bill_occurrences SET due_on = ? WHERE fixed_bill_id = ? AND cycle_key = ? AND status = 'pendente'
           AND ${ativa}`,
      )
      .bind(dueOn(dados.dueDay, ciclo), id, ciclo.key, id, householdId),
  ]);
  const gravada = await getFixedBill(db, householdId, id);
  return gravada === null ? { tipo: "nao_encontrada" } : { tipo: "ok", fixedBill: gravada };
}

// DELETE: arquiva (a conta para de valer daqui para a frente) e apaga só a ocorrência pendente do ciclo atual.
export async function archiveFixedBill(
  db: Db,
  entrada: { householdId: string; id: string; ciclo: Ciclo; now: string },
): Promise<boolean> {
  const { householdId, id, ciclo, now } = entrada;
  const [arquivada] = await db.$client.batch([
    db.$client
      .prepare(
        "UPDATE fixed_bills SET archived_at = ? WHERE id = ? AND household_id = ? AND archived_at IS NULL",
      )
      .bind(now, id, householdId),
    db.$client
      .prepare(
        `DELETE FROM fixed_bill_occurrences WHERE fixed_bill_id = ? AND cycle_key = ? AND status = 'pendente'
           AND EXISTS (SELECT 1 FROM fixed_bills WHERE id = ? AND household_id = ? AND archived_at IS NOT NULL)`,
      )
      .bind(id, ciclo.key, id, householdId),
  ]);
  return (arquivada?.meta.changes ?? 0) > 0;
}

// ---------------------------------------------------------------------------------------------------------------------
// Ligar e desligar um pagamento
// ---------------------------------------------------------------------------------------------------------------------

// Desliga só esta transação: a ocorrência do ciclo dela fica com a transação mais recente que sobrou, ou volta a pendente.
export function unlinkTransactionStmts(
  db: Db,
  entrada: { householdId: string; billId: string; transactionId: string; cycleKey: string | null },
): D1PreparedStatement[] {
  const { householdId, billId, transactionId, cycleKey } = entrada;
  const stmts = [
    db.$client
      .prepare(
        "UPDATE transactions SET fixed_bill_id = NULL WHERE id = ? AND household_id = ? AND fixed_bill_id = ?",
      )
      .bind(transactionId, householdId, billId),
  ];
  if (cycleKey === null) return stmts;
  const ligadas = `FROM transactions AS t WHERE t.household_id = ? AND t.fixed_bill_id = ? AND t.cycle_key = ? AND ${COUNTS_SQL}`;
  const ultima = (coluna: string) =>
    `(SELECT ${coluna} ${ligadas} ORDER BY t.local_date DESC, t.id DESC LIMIT 1)`;
  stmts.push(
    db.$client
      .prepare(
        `UPDATE fixed_bill_occurrences SET paid_transaction_id = ${ultima("t.id")}, paid_on = ${ultima("t.local_date")}
           WHERE fixed_bill_id = ? AND cycle_key = ? AND status = 'paga' AND EXISTS (SELECT 1 ${ligadas})`,
      )
      .bind(
        householdId,
        billId,
        cycleKey,
        householdId,
        billId,
        cycleKey,
        billId,
        cycleKey,
        householdId,
        billId,
        cycleKey,
      ),
    db.$client
      .prepare(
        `UPDATE fixed_bill_occurrences SET status = 'pendente', paid_on = NULL, paid_transaction_id = NULL
           WHERE fixed_bill_id = ? AND cycle_key = ? AND status = 'paga' AND NOT EXISTS (SELECT 1 ${ligadas})`,
      )
      .bind(billId, cycleKey, householdId, billId, cycleKey),
  );
  return stmts;
}

// Tira da conta as transações que viraram pagamento de cartão (os "iguais" marcados junto): cada ocorrência paga por
// transação fica com a mais recente que sobrou (fora do pagamento de cartão) ou volta a pendente. A paga à mão não muda.
export function unlinkCardPaymentsStmts(
  db: Db,
  entrada: { householdId: string; billId: string },
): D1PreparedStatement[] {
  const { householdId, billId } = entrada;
  const sobram = `FROM transactions AS t WHERE t.household_id = ? AND t.fixed_bill_id = ? AND t.cycle_key = fixed_bill_occurrences.cycle_key
    AND ${COUNTS_SQL} AND t.movement <> 'pagamento_fatura'`;
  const ultima = (coluna: string) =>
    `(SELECT ${coluna} ${sobram} ORDER BY t.local_date DESC, t.id DESC LIMIT 1)`;
  const doEstado = "fixed_bill_id = ? AND status = 'paga' AND paid_transaction_id IS NOT NULL";
  return [
    db.$client
      .prepare(
        `UPDATE fixed_bill_occurrences SET paid_transaction_id = ${ultima("t.id")}, paid_on = ${ultima("t.local_date")}
           WHERE ${doEstado} AND EXISTS (SELECT 1 ${sobram})`,
      )
      .bind(householdId, billId, householdId, billId, billId, householdId, billId),
    db.$client
      .prepare(
        `UPDATE fixed_bill_occurrences SET status = 'pendente', paid_on = NULL, paid_transaction_id = NULL
           WHERE ${doEstado} AND NOT EXISTS (SELECT 1 ${sobram})`,
      )
      .bind(billId, householdId, billId),
    db.$client
      .prepare(
        "UPDATE transactions SET fixed_bill_id = NULL WHERE household_id = ? AND fixed_bill_id = ? AND movement = 'pagamento_fatura'",
      )
      .bind(householdId, billId),
  ];
}

// "Não é conta fixa": tira todas as transações, apaga as ocorrências e arquiva a conta.
export function removeBillStmts(
  db: Db,
  entrada: { householdId: string; billId: string; now: string },
): D1PreparedStatement[] {
  const { householdId, billId, now } = entrada;
  return [
    db.$client
      .prepare("UPDATE transactions SET fixed_bill_id = NULL WHERE household_id = ? AND fixed_bill_id = ?")
      .bind(householdId, billId),
    db.$client
      .prepare(
        "DELETE FROM fixed_bill_occurrences WHERE fixed_bill_id = ? AND EXISTS (SELECT 1 FROM fixed_bills WHERE id = ? AND household_id = ?)",
      )
      .bind(billId, billId, householdId),
    db.$client
      .prepare(
        "UPDATE fixed_bills SET archived_at = ? WHERE id = ? AND household_id = ? AND archived_at IS NULL",
      )
      .bind(now, billId, householdId),
  ];
}

type LinhaDoPagamento = {
  id: string;
  movement: string;
  movement_original: string | null;
  amount_cents: number;
  local_date: string;
  cycle_key: string | null;
  hidden: number;
  removed_at: string | null;
  custom_name: string | null;
  counterparty_name: string | null;
  original_description: string;
  establishment_key: string | null;
  counterparty_key: string;
  category_id: string | null;
  spend_type: SpendType | null;
  fixed_bill_id: string | null;
};

const SQL_PAGAMENTO = `SELECT t.id AS id, t.movement AS movement, t.movement_original AS movement_original,
    t.amount_cents AS amount_cents, t.local_date AS local_date, t.cycle_key AS cycle_key, t.hidden AS hidden,
    t.removed_at AS removed_at, t.custom_name AS custom_name, t.counterparty_name AS counterparty_name,
    t.original_description AS original_description, t.establishment_key AS establishment_key,
    ${COUNTERPARTY_KEY_SQL} AS counterparty_key, t.category_id AS category_id, t.spend_type AS spend_type,
    t.fixed_bill_id AS fixed_bill_id
  FROM transactions AS t WHERE t.id = ? AND t.household_id = ?`;

const SQL_CALENDARIO = "SELECT key, starts_on, ends_on FROM cycles WHERE household_id = ? ORDER BY starts_on";

// A conta que já reconhece a chave da transação, nos dois escopos (um índice por escopo).
const sqlContaPelaChave = (): string =>
  ESCOPOS.map(
    (escopo) => `SELECT ${COLUNAS} FROM transactions AS t
      JOIN fixed_bills AS b ON b.household_id = t.household_id AND b.archived_at IS NULL
        AND b.match_scope = '${escopo}' AND b.match_value = ${chaveDoEscopo(escopo)}
      LEFT JOIN categories AS c ON c.id = b.category_id AND c.household_id = b.household_id
      WHERE t.id = ? AND t.household_id = ? AND t.movement IN ${listaDeMovimentos(escopo)}`,
  ).join(" UNION ALL ");

export type ResultadoDaMarca =
  | { tipo: "ok"; resposta: RespostaDaMarca }
  | { tipo: "nao_encontrada" }
  | { tipo: "conta_nao_encontrada" }
  | { tipo: "recusada"; mensagem: string };

const MOVIMENTO_INVALIDO = "Só uma saída visível pode ser conta fixa.";

// Só estas saídas valem como pagamento de conta fixa: com valor negativo, visíveis, de um movimento com forma e chave.
const ehPagamentoValido = (linha: LinhaDoPagamento): boolean =>
  linha.hidden === 0 &&
  linha.removed_at === null &&
  linha.amount_cents < 0 &&
  linha.movement_original === null &&
  matchTargetFor({
    movement: linha.movement,
    establishmentKey: linha.establishment_key,
    counterpartyKey: linha.counterparty_key,
  }) !== null;

// PUT /api/transactions/:id/fixed-bill. fixedBillId "nova" cria a conta a partir da transação (ou usa a que já tem a
// mesma chave), um id liga a uma conta existente, e null desliga (scope: só esta transação, ou a conta inteira).
export async function setTransactionFixedBill(
  db: Db,
  entrada: {
    householdId: string;
    transactionId: string;
    fixedBillId: string | null;
    scope: "transacao" | "conta";
    now: string;
  },
): Promise<ResultadoDaMarca> {
  const { householdId, transactionId, fixedBillId, scope, now } = entrada;
  const id = fixedBillId;
  const [pagamentoLido, calendarioLido, contaLida] = await db.$client.batch([
    db.$client.prepare(SQL_PAGAMENTO).bind(transactionId, householdId),
    db.$client.prepare(SQL_CALENDARIO).bind(householdId),
    id !== null && id !== "nova"
      ? db.$client.prepare(`${SQL_CONTAS} AND b.id = ?`).bind(householdId, id)
      : db.$client.prepare(sqlContaPelaChave()).bind(transactionId, householdId, transactionId, householdId),
  ]);
  const linha = pagamentoLido?.results[0] as LinhaDoPagamento | undefined;
  if (linha === undefined || linha.removed_at !== null) return { tipo: "nao_encontrada" };

  if (id === null) {
    const atual = linha.fixed_bill_id;
    if (atual === null) return { tipo: "ok", resposta: { fixedBill: null, alsoLinked: 0 } };
    await db.$client.batch(
      scope === "conta"
        ? removeBillStmts(db, { householdId, billId: atual, now })
        : unlinkTransactionStmts(db, {
            householdId,
            billId: atual,
            transactionId,
            cycleKey: linha.cycle_key,
          }),
    );
    return { tipo: "ok", resposta: { fixedBill: null, alsoLinked: 0 } };
  }

  if (!ehPagamentoValido(linha)) return { tipo: "recusada", mensagem: MOVIMENTO_INVALIDO };
  const alvo = matchTargetFor({
    movement: linha.movement,
    establishmentKey: linha.establishment_key,
    counterpartyKey: linha.counterparty_key,
  });
  if (alvo === null) return { tipo: "recusada", mensagem: MOVIMENTO_INVALIDO };

  const existente = contaLida?.results[0] as LinhaDaConta | undefined;
  if (id !== "nova" && existente === undefined) return { tipo: "conta_nao_encontrada" };
  const molde = billFromTransaction({
    movement: linha.movement,
    amountCents: linha.amount_cents,
    localDate: linha.local_date,
    customName: linha.custom_name,
    counterpartyName: linha.counterparty_name,
    originalDescription: linha.original_description,
    establishmentKey: linha.establishment_key,
    counterpartyKey: linha.counterparty_key,
    categoryId: linha.category_id,
    spendType: linha.spend_type,
  });
  if (molde === null) return { tipo: "recusada", mensagem: MOVIMENTO_INVALIDO };

  // Uma conta de cartão só recebe compra de cartão, e as outras só saídas de conta: senão a compra contaria duas vezes.
  if (
    existente !== undefined &&
    (molde.paymentMethod === "cartao") !== (existente.payment_method === "cartao")
  )
    return { tipo: "recusada", mensagem: "Esta conta tem outra forma de pagamento." };

  const billId = existente?.id ?? crypto.randomUUID();
  const conta = existente ?? null;
  // Trocar de conta: a conta de antes sai. Se ela nasceu de marcar e tem a chave deste pagamento, vira esta (as
  // transações dela passam para a nova, e ela é arquivada); em qualquer outro caso, só este pagamento deixa de ser dela.
  const contaAnterior =
    linha.fixed_bill_id !== null && linha.fixed_bill_id !== billId ? linha.fixed_bill_id : null;
  const anteriorLida =
    contaAnterior === null
      ? null
      : await db.$client
          .prepare(
            "SELECT source, match_scope, match_value FROM fixed_bills WHERE id = ? AND household_id = ?",
          )
          .bind(contaAnterior, householdId)
          .first<{ source: string; match_scope: string | null; match_value: string | null }>();
  const fundeAnterior =
    contaAnterior !== null &&
    alvo.value !== null &&
    anteriorLida?.source === "marcada" &&
    anteriorLida?.match_scope === alvo.scope &&
    anteriorLida?.match_value === alvo.value;
  const diaDoVencimento = conta === null ? molde.dueDay : conta.due_day;
  const calendario = (calendarioLido?.results ?? []) as { key: string; starts_on: string; ends_on: string }[];
  const ciclos: Ciclo[] = calendario.map((c) => ({ key: c.key, startsOn: c.starts_on, endsOn: c.ends_on }));
  const anteriorDe = (chave: string): string | null => {
    const posicao = ciclos.findIndex((c) => c.key === chave);
    return posicao > 0 ? (ciclos[posicao - 1]?.key ?? null) : null;
  };

  // Os iguais: as outras saídas da mesma chave, sem conta (o histórico entra: o mês passado já conta na previsão).
  const temChave = alvo.value !== null;
  const iguais = temChave
    ? `(t.fixed_bill_id IS NULL AND ${chaveDoEscopo(alvo.scope)} = ? AND t.movement IN ${listaDeMovimentos(alvo.scope)} AND ((t.movement = 'compra') = ?) AND t.amount_cents < 0 AND ${COUNTS_SQL})`
    : "0";
  // A mesma regra da forma de pagamento do PUT: compra de cartão só entra em conta de cartão, e as saídas de conta, nas outras.
  const contaDeCartao = (conta?.payment_method ?? molde.paymentMethod) === "cartao";
  const parametrosDosIguais = temChave ? [alvo.value, contaDeCartao ? 1 : 0] : [];
  const universo = `t.household_id = ? AND t.amount_cents < 0 AND ${COUNTS_SQL} AND (t.fixed_bill_id = ? OR t.fixed_bill_id = ? OR t.id = ? OR ${iguais})`;
  const parametrosDoUniverso = [
    householdId,
    billId,
    fundeAnterior ? contaAnterior : billId,
    transactionId,
    ...parametrosDosIguais,
  ];

  const [porCicloLido, ultimaLida, manuaisLidas] = await db.$client.batch([
    db.$client
      .prepare(
        `SELECT t.cycle_key AS k, -SUM(t.amount_cents) AS total,
           MAX(t.local_date || '|' || t.id || '|' || (-t.amount_cents)) AS ultimo
         FROM transactions AS t WHERE t.cycle_key IS NOT NULL AND ${universo} GROUP BY t.cycle_key`,
      )
      .bind(...parametrosDoUniverso),
    db.$client
      .prepare(
        `SELECT -t.amount_cents AS cents FROM transactions AS t WHERE ${universo} ORDER BY t.local_date DESC, t.id DESC LIMIT 1`,
      )
      .bind(...parametrosDoUniverso),
    db.$client
      .prepare(
        "SELECT cycle_key AS k, expected_cents AS e FROM fixed_bill_occurrences WHERE fixed_bill_id = ? AND status = 'paga' AND paid_transaction_id IS NULL",
      )
      .bind(billId),
  ]);
  const porCiclo = (porCicloLido?.results ?? []) as { k: string; total: number; ultimo: string }[];
  const totais = new Map(porCiclo.map((linhaDoCiclo) => [linhaDoCiclo.k, linhaDoCiclo.total]));
  const manuais = new Map(
    ((manuaisLidas?.results ?? []) as { k: string; e: number }[]).map((m) => [m.k, m.e]),
  );
  const maisRecente =
    (ultimaLida?.results[0] as { cents: number } | undefined)?.cents ?? Math.abs(linha.amount_cents);
  const valorDaConta = maisRecente;
  const anterior = (chave: string): PagoNoCicloAnterior | null => {
    const chaveAnterior = anteriorDe(chave);
    if (chaveAnterior === null) return null;
    return {
      linkedCents: totais.get(chaveAnterior) ?? 0,
      paidWithoutTransactionCents: manuais.get(chaveAnterior) ?? 0,
    };
  };

  const pagas = porCiclo.flatMap((linhaDoCiclo): EntradaDeOcorrenciaPaga[] => {
    const ciclo = ciclos.find((c) => c.key === linhaDoCiclo.k);
    if (ciclo === undefined) return [];
    const ultimo = linhaDoCiclo.ultimo.split("|");
    return [
      {
        b: billId,
        k: ciclo.key,
        d: dueOn(diaDoVencimento, ciclo),
        e: projectedCents(valorDaConta, anterior(ciclo.key)),
        t: ultimo[1] ?? "",
        o: ultimo[0] ?? "",
      },
    ];
  });

  const hoje = todayInSaoPaulo(now);
  const atual = cycleForDate(hoje, ciclos);
  const comandos: D1PreparedStatement[] = [];
  if (anterior !== null && fundeAnterior) {
    comandos.push(
      db.$client
        .prepare(
          "UPDATE fixed_bills SET archived_at = ? WHERE id = ? AND household_id = ? AND archived_at IS NULL",
        )
        .bind(now, contaAnterior, householdId),
      db.$client
        .prepare(
          "DELETE FROM fixed_bill_occurrences WHERE fixed_bill_id = ? AND EXISTS (SELECT 1 FROM fixed_bills WHERE id = ? AND household_id = ?)",
        )
        .bind(contaAnterior, contaAnterior, householdId),
    );
  } else if (contaAnterior !== null) {
    comandos.push(
      ...unlinkTransactionStmts(db, {
        householdId,
        billId: contaAnterior,
        transactionId,
        cycleKey: linha.cycle_key,
      }),
    );
  }
  if (existente === undefined) {
    comandos.push(
      db.$client
        .prepare(
          `INSERT INTO fixed_bills (id, household_id, name, amount_cents, due_day, payment_method, source, match_scope,
             match_value, category_id, spend_type, remind_3_days) VALUES (?, ?, ?, ?, ?, ?, 'marcada', ?, ?, ?, ?, ?)`,
        )
        .bind(
          billId,
          householdId,
          molde.name,
          valorDaConta,
          molde.dueDay,
          molde.paymentMethod,
          molde.matchScope,
          molde.matchValue,
          molde.categoryId,
          molde.spendType,
          molde.remind3Days ? 1 : 0,
        ),
    );
  } else if (existente.match_value === null && temChave) {
    // Conta à mão sem chave ganha a da primeira transação, se nenhuma outra conta ativa já a tem.
    comandos.push(
      db.$client
        .prepare(
          `UPDATE fixed_bills SET match_scope = ?, match_value = ? WHERE id = ? AND household_id = ? AND match_value IS NULL
             AND NOT EXISTS (SELECT 1 FROM fixed_bills AS o WHERE o.household_id = ? AND o.archived_at IS NULL
               AND o.match_scope = ? AND o.match_value = ?)`,
        )
        .bind(alvo.scope, alvo.value, billId, householdId, householdId, alvo.scope, alvo.value),
    );
  }
  comandos.push(
    db.$client
      .prepare("UPDATE transactions SET fixed_bill_id = ? WHERE id = ? AND household_id = ?")
      .bind(billId, transactionId, householdId),
  );
  if (contaAnterior !== null && fundeAnterior) {
    comandos.push(
      db.$client
        .prepare("UPDATE transactions SET fixed_bill_id = ? WHERE household_id = ? AND fixed_bill_id = ?")
        .bind(billId, householdId, contaAnterior),
    );
  }
  const posicaoDosIguais = comandos.length;
  if (temChave) {
    comandos.push(
      db.$client
        .prepare(
          `UPDATE transactions AS t SET fixed_bill_id = ? WHERE t.household_id = ? AND ${iguais} AND t.id <> ?`,
        )
        .bind(billId, householdId, ...parametrosDosIguais, transactionId),
    );
  }
  if (pagas.length > 0) comandos.push(upsertPaidOccurrencesStmt(db, pagas));
  if (atual !== null) {
    const esperadoAtual = projectedCents(valorDaConta, anterior(atual.key));
    comandos.push(
      db.$client
        .prepare(
          `INSERT OR IGNORE INTO fixed_bill_occurrences (id, fixed_bill_id, cycle_key, due_on, expected_cents, status)
           VALUES (?, ?, ?, ?, ?, 'pendente')`,
        )
        .bind(crypto.randomUUID(), billId, atual.key, dueOn(diaDoVencimento, atual), esperadoAtual),
      db.$client
        .prepare(
          "UPDATE fixed_bill_occurrences SET expected_cents = ? WHERE fixed_bill_id = ? AND cycle_key = ? AND status = 'pendente'",
        )
        .bind(esperadoAtual, billId, atual.key),
    );
  }
  comandos.push(
    db.$client
      .prepare("UPDATE fixed_bills SET amount_cents = ? WHERE id = ? AND household_id = ?")
      .bind(valorDaConta, billId, householdId),
  );
  const resultados = await db.$client.batch(comandos);
  const nome = existente?.name ?? molde.name;
  return {
    tipo: "ok",
    resposta: {
      fixedBill: { id: billId, name: nome },
      alsoLinked: temChave ? (resultados[posicaoDosIguais]?.meta.changes ?? 0) : 0,
    },
  };
}
