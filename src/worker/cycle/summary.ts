import { dayIndex, todayInSaoPaulo } from "../../shared/cycle";
import {
  buildCycleSummary,
  type CycleSummary,
  type EntradaDoResumo,
  type SaldoDoBanco,
} from "../../shared/cycle-summary";
import { limitPct } from "../../shared/spend-types";
import { SO_DA_ULTIMA_LEITURA } from "../accounts/saldos";
import type { Db } from "../db/client";
import { pendingPayablesParams, pendingPayablesTotalSql } from "../payables/pending";
import { SPENT_IN_LIMIT_SQL } from "./predicates";
import { ensureCycleSnapshot } from "./snapshot";

// Resumo do dia (TASK-0804): tudo somado no SQL a cada leitura, nenhum total gravado. Um ensureCycleSnapshot e um
// db.batch() de leitura. Os números da fotografia vêm da linha de cycles lida no batch, nunca do retorno do
// ensureCycleSnapshot (que pode ser o cálculo de quem perdeu a corrida); dele só se usa a flag provisional.

export class CycleNotFoundError extends Error {
  constructor() {
    super("Esse ciclo ainda não existe.");
  }
}

type LinhaDoCiclo = {
  key: string;
  starts_on: string;
  ends_on: string;
  prev_income_cents: number | null;
  spend_limit_cents: number | null;
  recurring_cents: number | null;
  daily_target_cents: number | null;
  target_computed_on: string | null;
  balance_closed_at: string | null;
  pct_fixed: number | null;
  pct_comfort: number | null;
  pct_education: number | null;
  pct_extras: number | null;
  pct_goals: number | null;
  pct_pleasures: number | null;
  prev_key: string | null;
  prev_starts_on: string | null;
  prev_ends_on: string | null;
};

const SQL_CICLO = `SELECT c.key, c.starts_on, c.ends_on, c.prev_income_cents, c.spend_limit_cents, c.recurring_cents,
    c.daily_target_cents, c.target_computed_on, c.balance_closed_at, c.pct_fixed, c.pct_comfort, c.pct_education,
    c.pct_extras, c.pct_goals, c.pct_pleasures, p.key AS prev_key, p.starts_on AS prev_starts_on, p.ends_on AS prev_ends_on
  FROM cycles AS c
  LEFT JOIN cycles AS p ON p.household_id = c.household_id AND p.key =
    (SELECT key FROM cycles WHERE household_id = c.household_id AND ends_on < c.starts_on ORDER BY ends_on DESC LIMIT 1)
  WHERE c.household_id = ? AND c.key = ?`;

const SQL_GASTO = `SELECT COALESCE(-SUM(t.amount_cents), 0) AS spent,
    COALESCE(-SUM(CASE WHEN t.local_date <= ? THEN t.amount_cents END), 0) AS spent_to_date
  FROM transactions AS t WHERE t.household_id = ? AND t.cycle_key = ? AND ${SPENT_IN_LIMIT_SQL}`;

// O mesmo dia do ciclo anterior, sem passar do fim dele (o MIN espelha sameDayInPrevious).
const SQL_GASTO_ANTERIOR = `SELECT COALESCE(-SUM(t.amount_cents), 0) AS spent
  FROM cycles AS p JOIN transactions AS t ON t.household_id = p.household_id AND t.cycle_key = p.key
  WHERE p.household_id = ? AND p.key = (SELECT key FROM cycles WHERE household_id = ? AND ends_on < ?
      ORDER BY ends_on DESC LIMIT 1)
    AND t.local_date <= MIN(date(p.starts_on, '+' || (? - 1) || ' days'), p.ends_on) AND ${SPENT_IN_LIMIT_SQL}`;

const SQL_CONTAS_A_VENCER = `SELECT COALESCE(SUM(o.expected_cents), 0) AS total
  FROM fixed_bill_occurrences AS o JOIN fixed_bills AS b ON b.id = o.fixed_bill_id
  WHERE b.household_id = ? AND o.cycle_key = ? AND o.status = 'pendente' AND b.archived_at IS NULL
    AND COALESCE(b.spend_type, 'prazeres') NOT IN ('metas', 'investimentos')`;

// Saldo negativo é cheque especial: o Inter o manda assim, sem o uso do limite à parte (chequeEspecialDe, TASK-0225).
const SQL_SALDOS = `SELECT bi.institution_name AS name, SUM(MAX(a.balance_cents, 0)) AS balance_cents,
    SUM(MAX(a.overdraft_used_cents, -MIN(a.balance_cents, 0))) AS overdraft_cents, MAX(a.balance_at) AS balance_at
  FROM accounts AS a JOIN bank_items AS bi ON bi.id = a.bank_item_id
  JOIN pluggy_connections AS pc ON pc.id = bi.connection_id
  WHERE pc.household_id = ? AND bi.disconnected_at IS NULL AND a.kind = 'corrente' AND ${SO_DA_ULTIMA_LEITURA}
  GROUP BY bi.id ORDER BY bi.created_at, bi.id`;

const primeira = <T>(r: D1Result<unknown> | undefined): T | undefined =>
  (r?.results ?? [])[0] as T | undefined;

export async function getCycleSummary(
  db: Db,
  householdId: string,
  opcoes: { cycleKey?: string; now: Date },
): Promise<CycleSummary> {
  const hoje = todayInSaoPaulo(opcoes.now);
  const garantida = await ensureCycleSnapshot(db, householdId, opcoes.now);
  const chave = opcoes.cycleKey ?? garantida.cycle.key;
  const noCicloDeHoje = chave === garantida.cycle.key;
  const c = db.$client;

  const consultas = [
    c.prepare(SQL_CICLO).bind(householdId, chave),
    c.prepare(SQL_GASTO).bind(hoje, householdId, chave),
    c.prepare(SQL_CONTAS_A_VENCER).bind(householdId, chave),
  ];
  if (noCicloDeHoje) {
    consultas.push(
      c
        .prepare(SQL_GASTO_ANTERIOR)
        .bind(householdId, householdId, garantida.cycle.startsOn, dayIndex(hoje, garantida.cycle)),
      c.prepare(pendingPayablesTotalSql).bind(...pendingPayablesParams(householdId, chave)),
      c.prepare(SQL_SALDOS).bind(householdId),
    );
  }
  const [ciclo, gasto, aVencer, anterior, pendentes, saldos] = await c.batch(consultas);

  const linha = primeira<LinhaDoCiclo>(ciclo);
  if (linha === undefined || linha.starts_on > hoje) throw new CycleNotFoundError();

  const provisoria = noCicloDeHoje && garantida.provisional;
  const pct = {
    fixos: linha.pct_fixed ?? 0,
    conforto: linha.pct_comfort ?? 0,
    educacao: linha.pct_education ?? 0,
    extras: linha.pct_extras ?? 0,
    metas: linha.pct_goals ?? 0,
    prazeres: linha.pct_pleasures ?? 0,
  };
  const gravada = linha.target_computed_on !== null;
  const g = primeira<{ spent: number; spent_to_date: number }>(gasto);

  const entrada: EntradaDoResumo = {
    cycle: { key: linha.key, startsOn: linha.starts_on, endsOn: linha.ends_on },
    prevCycle: linha.prev_key
      ? {
          key: linha.prev_key,
          startsOn: linha.prev_starts_on as string,
          endsOn: linha.prev_ends_on as string,
        }
      : null,
    provisional: provisoria,
    snapshot: provisoria
      ? {
          prevIncomeCents: garantida.snapshot.prevIncomeCents,
          limitPct: limitPct(garantida.snapshot.pct),
          spendLimitCents: garantida.snapshot.spendLimitCents,
          recurringCents: garantida.snapshot.recurringCents,
          dailyTargetCents: garantida.snapshot.dailyTargetCents,
          targetComputedOn: null,
        }
      : {
          prevIncomeCents: linha.prev_income_cents,
          limitPct: gravada ? limitPct(pct) : null,
          spendLimitCents: linha.spend_limit_cents,
          recurringCents: linha.recurring_cents,
          dailyTargetCents: linha.daily_target_cents,
          targetComputedOn: linha.target_computed_on,
        },
    spentCents: g?.spent ?? 0,
    spentToDateCents: g?.spent_to_date ?? 0,
    prevSameDaySpentCents: primeira<{ spent: number }>(anterior)?.spent ?? 0,
    recurringPendingCents: primeira<{ total: number }>(aVencer)?.total ?? 0,
    pendingCents: primeira<{ total: number }>(pendentes)?.total ?? 0,
    banks: ((saldos?.results ?? []) as Record<string, unknown>[]).map(
      (s): SaldoDoBanco => ({
        name: s.name as string,
        balanceCents: s.balance_cents as number,
        overdraftCents: s.overdraft_cents as number,
        balanceAt: s.balance_at as string,
      }),
    ),
    balanceClosedAt: linha.balance_closed_at,
  };
  return buildCycleSummary(entrada, hoje);
}
