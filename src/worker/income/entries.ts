import { INCOME_CANDIDATE_MOVEMENTS } from "../../shared/categorization";
import {
  type EntradasDoCiclo,
  LIMITE_DE_ENTRADAS,
  SUBTIPO_EXTRA_DO_SALARIO,
} from "../../shared/income-entries";
import type { Db } from "../db/client";
import { EXTRA_DO_RECEBIMENTO } from "./cycle-income";

// Entradas do ciclo para a tela Renda (TASK-0904): um lote de três leituras (pendentes, variável e reembolsos), só do
// ciclo e do lar. A soma e os totais não passam por aqui: vêm de computeCycleIncome.

const MOVIMENTOS = INCOME_CANDIDATE_MOVEMENTS.map((movimento) => `'${movimento}'`).join(", ");

const SQL_CICLO = "SELECT key FROM cycles WHERE household_id = ? AND key = ?";

const SQL_PENDENTES = `SELECT t.id AS id, t.movement AS movement, t.amount_cents AS amount_cents, t.local_date AS local_date,
    t.counterparty_name AS counterparty_name, bi.institution_name AS institution_name, COUNT(*) OVER () AS total
  FROM transactions AS t LEFT JOIN bank_items AS bi ON bi.id = t.bank_item_id
  WHERE t.household_id = ? AND t.cycle_key = ? AND t.movement IN (${MOVIMENTOS}) AND t.amount_cents > 0
    AND t.income_kind IS NULL AND t.hidden = 0 AND t.removed_at IS NULL AND t.categorized_at IS NULL
  ORDER BY t.local_date DESC, t.id DESC LIMIT 1`;

const colunas = (
  valor: string,
  subtipo: string,
) => `t.id AS id, t.movement AS movement, t.local_date AS local_date,
    ${valor} AS amount_cents, t.custom_name AS custom_name, t.counterparty_name AS counterparty_name,
    t.original_description AS original_description, bi.institution_name AS institution_name,
    ${subtipo} AS income_subtype, t.hidden AS hidden`;
const COLUNAS = colunas("t.amount_cents", "t.income_subtype");

// A renda variável e a parte extra dos salários (13º, PLR), que conta junto com ela.
const SQL_VARIAVEL = `SELECT ${COLUNAS}
  FROM transactions AS t LEFT JOIN bank_items AS bi ON bi.id = t.bank_item_id
  WHERE t.household_id = ? AND t.cycle_key = ? AND t.hidden = 0 AND t.removed_at IS NULL
    AND (t.income_kind = 'variavel' OR (t.income_kind IS NULL AND t.movement = 'rendimento'))
  UNION ALL
  SELECT ${colunas(EXTRA_DO_RECEBIMENTO, `'${SUBTIPO_EXTRA_DO_SALARIO}'`)}
  FROM fixed_income_receipts AS r
  JOIN fixed_incomes AS f ON f.id = r.fixed_income_id AND f.household_id = ?
  JOIN transactions AS t ON t.id = r.transaction_id
  LEFT JOIN bank_items AS bi ON bi.id = t.bank_item_id
  WHERE r.cycle_key = ? AND r.extra_cents > 0 AND t.hidden = 0 AND t.removed_at IS NULL
  ORDER BY local_date, id LIMIT ${LIMITE_DE_ENTRADAS}`;

const SQL_REEMBOLSOS = `SELECT ${COLUNAS}
  FROM transactions AS t LEFT JOIN bank_items AS bi ON bi.id = t.bank_item_id
  WHERE t.household_id = ? AND t.cycle_key = ? AND t.hidden = 1 AND t.hidden_reason = 'reembolso_terceiros'
    AND t.removed_at IS NULL
  ORDER BY t.local_date, t.id LIMIT ${LIMITE_DE_ENTRADAS}`;

type Linha = {
  id: string;
  movement: string;
  local_date: string;
  amount_cents: number;
  custom_name: string | null;
  counterparty_name: string | null;
  original_description: string;
  institution_name: string | null;
  income_subtype: string | null;
  hidden: number;
};

const entrada = (l: Linha) => ({
  transactionId: l.id,
  movement: l.movement,
  localDate: l.local_date,
  amountCents: l.amount_cents,
  customName: l.custom_name,
  counterpartyName: l.counterparty_name,
  originalDescription: l.original_description,
  institutionName: l.institution_name,
  incomeSubtype: l.income_subtype,
  hidden: l.hidden === 1,
});

// null quando o ciclo não existe no lar.
export async function loadIncomeEntries(
  db: Db,
  householdId: string,
  cycleKey: string,
): Promise<EntradasDoCiclo | null> {
  const [ciclo, pendentes, variavel, reembolsos] = await db.$client.batch([
    db.$client.prepare(SQL_CICLO).bind(householdId, cycleKey),
    db.$client.prepare(SQL_PENDENTES).bind(householdId, cycleKey),
    db.$client.prepare(SQL_VARIAVEL).bind(householdId, cycleKey, householdId, cycleKey),
    db.$client.prepare(SQL_REEMBOLSOS).bind(householdId, cycleKey),
  ]);
  if ((ciclo?.results ?? []).length === 0) return null;
  const primeira = (pendentes?.results ?? [])[0] as (Linha & { total: number }) | undefined;
  return {
    cycleKey,
    pending: {
      count: primeira?.total ?? 0,
      first: primeira
        ? {
            transactionId: primeira.id,
            movement: primeira.movement,
            amountCents: primeira.amount_cents,
            localDate: primeira.local_date,
            counterpartyName: primeira.counterparty_name,
            institutionName: primeira.institution_name,
          }
        : null,
    },
    variable: ((variavel?.results ?? []) as Linha[]).map(entrada),
    reimbursements: ((reembolsos?.results ?? []) as Linha[]).map(entrada),
  };
}
