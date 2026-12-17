import {
  BANCO_MANUAL,
  type CorpoDaDespesa,
  type DespesaLancada,
  primeiroDiaDaDespesa,
} from "../../shared/api/manual-expenses";
import { cycleForDate } from "../../shared/cycle";
import { todayInSaoPaulo } from "../../shared/sao-paulo-date";
import { setTransactionCategoryStmt } from "../categorization/apply";
import { ensureCalendar, loadCalendar } from "../cycle/calendar";
import type { Db } from "../db/client";

// Despesa lançada à mão (TASK-0223). Fica em transactions, como as do banco, e por isso entra sozinha nos gastos, nas
// categorias, no relatório e no backup. A tabela exige banco e conta: cada lar ganha uma conexão, um banco e uma conta
// internos, com este id, criados na primeira despesa. O banco nasce desconectado e a conexão não tem chaves: a
// sincronização não os lê, e a lista de conexões os esconde (src/worker/pluggy/connections.ts).
export const idDoManual = (householdId: string): string => `manual:${householdId}`;

export type ResultadoDaDespesa =
  | { ok: true; despesa: DespesaLancada }
  | { ok: false; fields: Record<string, string> };

export async function lancarDespesa(
  db: Db,
  householdId: string,
  memberId: string,
  corpo: CorpoDaDespesa,
  agora: Date,
): Promise<ResultadoDaDespesa> {
  const c = db.$client;
  const hoje = todayInSaoPaulo(agora);
  const fields: Record<string, string> = {};
  if (corpo.date > hoje || corpo.date < primeiroDiaDaDespesa(hoje)) {
    fields.date = "Escolha um dia deste ano ou do ano passado, até hoje.";
  }
  const [categoria, renda] = await c.batch([
    c
      .prepare("SELECT 1 AS ok FROM categories WHERE id = ? AND household_id = ? AND archived_at IS NULL")
      .bind(corpo.categoryId, householdId),
    c
      .prepare(
        "SELECT 1 AS ok FROM fixed_incomes WHERE id = ? AND household_id = ? AND currency = 'USD' AND archived_at IS NULL",
      )
      .bind(corpo.fixedIncomeId, householdId),
  ]);
  if ((categoria?.results ?? []).length === 0) fields.categoryId = "Escolha a categoria.";
  if (corpo.fixedIncomeId !== null && (renda?.results ?? []).length === 0) {
    fields.fixedIncomeId = "Escolha um salário em dólar.";
  }
  if (Object.keys(fields).length > 0) return { ok: false, fields };

  await ensureCalendar(db, householdId, corpo.date, hoje);
  const ciclo = cycleForDate(corpo.date, await loadCalendar(db, householdId));
  if (ciclo === null) throw new Error("sem ciclo para a data da despesa");

  const id = crypto.randomUUID();
  const manual = idDoManual(householdId);
  const now = agora.toISOString();
  await c.batch([
    c
      .prepare(
        "INSERT INTO pluggy_connections (id, household_id, label, created_at) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO NOTHING",
      )
      .bind(manual, householdId, manual, now),
    c
      .prepare(
        `INSERT INTO bank_items (id, connection_id, institution_name, disconnected_at, created_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (id) DO NOTHING`,
      )
      .bind(manual, manual, BANCO_MANUAL, now, now),
    c
      .prepare(
        `INSERT INTO accounts (id, bank_item_id, kind, name, balance_cents, balance_at) VALUES (?, ?, 'outra', ?, 0, ?)
         ON CONFLICT (id) DO NOTHING`,
      )
      .bind(manual, manual, BANCO_MANUAL, now),
    // movement_locked: a classificação do banco (par de transferência, texto de fatura) não mexe no que foi lançado à mão.
    c
      .prepare(
        `INSERT INTO transactions (id, household_id, external_id, bank_item_id, account_id, movement, movement_locked,
           occurred_at, local_date, amount_cents, original_description, cycle_key, fixed_income_id, last_seen_at)
         VALUES (?, ?, ?, ?, ?, 'outro', 1, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        householdId,
        id,
        manual,
        manual,
        `${corpo.date}T00:00:00.000Z`,
        corpo.date,
        -corpo.amountCents,
        corpo.description,
        ciclo.key,
        corpo.fixedIncomeId,
        now,
      ),
    setTransactionCategoryStmt(db, {
      householdId,
      transactionId: id,
      categoryId: corpo.categoryId,
      by: memberId,
      ruleId: null,
      now,
    }),
  ]);
  return { ok: true, despesa: { id, cycleKey: ciclo.key } };
}

// Só a despesa lançada à mão se apaga; a do banco, não. false: não existe, já foi apagada ou não é deste lar.
export async function apagarDespesa(db: Db, householdId: string, id: string, agora: Date): Promise<boolean> {
  const feito = await db.$client
    .prepare(
      "UPDATE transactions SET removed_at = ? WHERE id = ? AND household_id = ? AND bank_item_id = ? AND removed_at IS NULL",
    )
    .bind(agora.toISOString(), id, householdId, idDoManual(householdId))
    .run();
  return (feito.meta?.changes ?? 0) > 0;
}
