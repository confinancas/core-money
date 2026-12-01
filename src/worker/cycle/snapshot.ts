import { addDays, type Ciclo, dayIndex, totalDays } from "../../shared/cycle";
import { dailyTargetCents, spendLimitCents } from "../../shared/cycle-math";
import { todayInSaoPaulo } from "../../shared/sao-paulo-date";
import { limitPct, type PlannedPercentages } from "../../shared/spend-types";
import type { Db } from "../db/client";
import { ensureOccurrences } from "../fixed-bills/service";
import { computeCycleIncome } from "../income/cycle-income";
import { INICIO_DO_DIA_EM_SAO_PAULO } from "../sync/regras";
import { ensureCalendar } from "./calendar";
import { isSnapshotReady } from "./snapshot-ready";

export { isSnapshotReady };

// Fotografia do ciclo (TASK-0803): a renda do ciclo anterior, o limite, as contas que se repetem e a meta por dia,
// gravados uma vez no começo do ciclo, depois da atualização do dia. Tudo em centavos inteiros.

export type Fotografia = {
  prevIncomeCents: number;
  spendLimitCents: number | null;
  recurringCents: number;
  dailyTargetCents: number | null;
  targetComputedOn: string | null;
  pct: PlannedPercentages;
};

export type ResultadoDaFotografia = { cycle: Ciclo; snapshot: Fotografia; provisional: boolean };

const CICLO_DE_HOJE = "household_id = ? AND starts_on <= ? AND ends_on >= ?";
// Janela das execuções lidas: mais larga que qualquer ciclo; quem decide é isSnapshotReady.
const JANELA_DE_EXECUCOES_DIAS = 62;

type Pcts = {
  pct_fixed: number | null;
  pct_comfort: number | null;
  pct_education: number | null;
  pct_extras: number | null;
  pct_goals: number | null;
  pct_pleasures: number | null;
};

type LinhaDoCiclo = Pcts & {
  key: string;
  starts_on: string;
  ends_on: string;
  target_computed_on: string | null;
  prev_income_cents: number | null;
  recurring_cents: number | null;
};

const primeira = <T>(r: D1Result<unknown> | undefined): T | undefined =>
  (r?.results ?? [])[0] as T | undefined;

const linhas = <T>(r: D1Result<unknown> | undefined): T[] => (r?.results ?? []) as T[];

const percentuais = (l: Pcts): PlannedPercentages => ({
  fixos: l.pct_fixed ?? 0,
  conforto: l.pct_comfort ?? 0,
  educacao: l.pct_education ?? 0,
  extras: l.pct_extras ?? 0,
  metas: l.pct_goals ?? 0,
  prazeres: l.pct_pleasures ?? 0,
});

// Uma ida de leitura: o ciclo de hoje, o anterior, os percentuais do lar, os bancos ativos, as execuções recentes, as
// ocorrências do ciclo e as contas fixas que contam no limite.
function ler(db: Db, householdId: string, hoje: string) {
  const c = db.$client;
  const desde = INICIO_DO_DIA_EM_SAO_PAULO(addDays(hoje, -JANELA_DE_EXECUCOES_DIAS));
  const cicloDeHoje = `(SELECT key FROM cycles WHERE ${CICLO_DE_HOJE})`;
  const contaNoLimite = "COALESCE(b.spend_type, 'prazeres') NOT IN ('metas', 'investimentos')";
  return c.batch([
    c
      .prepare(
        `SELECT key, starts_on, ends_on, target_computed_on, prev_income_cents, recurring_cents, pct_fixed, pct_comfort,
           pct_education, pct_extras, pct_goals, pct_pleasures
         FROM cycles WHERE ${CICLO_DE_HOJE}`,
      )
      .bind(householdId, hoje, hoje),
    c
      .prepare(
        `SELECT key FROM cycles WHERE household_id = ? AND ends_on < (SELECT starts_on FROM cycles WHERE ${CICLO_DE_HOJE})
         ORDER BY ends_on DESC LIMIT 1`,
      )
      .bind(householdId, householdId, hoje, hoje),
    c
      .prepare(
        "SELECT pct_fixed, pct_comfort, pct_education, pct_extras, pct_goals, pct_pleasures FROM households WHERE id = ?",
      )
      .bind(householdId),
    c
      .prepare(
        `SELECT bi.id AS id FROM bank_items AS bi JOIN pluggy_connections AS pc ON pc.id = bi.connection_id
         WHERE pc.household_id = ? AND bi.disconnected_at IS NULL`,
      )
      .bind(householdId),
    c
      .prepare(
        `SELECT r.bank_item_id AS bank_item_id, r.started_at AS started_at, r.finished_at AS finished_at
         FROM sync_runs AS r JOIN bank_items AS bi ON bi.id = r.bank_item_id
         JOIN pluggy_connections AS pc ON pc.id = bi.connection_id
         WHERE pc.household_id = ? AND r.finished_at IS NOT NULL AND r.started_at >= ?`,
      )
      .bind(householdId, desde),
    c
      .prepare(
        `SELECT o.expected_cents AS expected_cents FROM fixed_bill_occurrences AS o
         JOIN fixed_bills AS b ON b.id = o.fixed_bill_id
         WHERE b.household_id = ? AND o.cycle_key = ${cicloDeHoje} AND ${contaNoLimite}`,
      )
      .bind(householdId, householdId, hoje, hoje),
    c
      .prepare(
        `SELECT b.id AS id FROM fixed_bills AS b WHERE b.household_id = ? AND b.archived_at IS NULL AND ${contaNoLimite}`,
      )
      .bind(householdId),
  ]);
}

// Garante a fotografia do ciclo de hoje. Já gravada: refaz a renda do ciclo anterior e a previsão, e regrava o limite e a
// meta se uma delas mudou (os percentuais do ciclo ficam). Não gravada: grava só depois da atualização do dia
// (isSnapshotReady); antes, devolve o cálculo como provisório. No máximo 5 idas ao D1.
export async function ensureCycleSnapshot(
  db: Db,
  householdId: string,
  now: Date,
): Promise<ResultadoDaFotografia> {
  const hoje = todayInSaoPaulo(now);
  let lido = await ler(db, householdId, hoje);
  if (primeira(lido[0]) === undefined) {
    await ensureCalendar(db, householdId, hoje, hoje);
    lido = await ler(db, householdId, hoje);
  }
  const atual = primeira<LinhaDoCiclo>(lido[0]);
  if (atual === undefined) throw new Error("sem ciclo para hoje");
  const ciclo: Ciclo = { key: atual.key, startsOn: atual.starts_on, endsOn: atual.ends_on };
  const anterior = primeira<{ key: string }>(lido[1]);
  const gravada = atual.target_computed_on !== null;

  const renda = anterior ? await computeCycleIncome(db, householdId, anterior.key) : null;
  const prevIncomeCents = renda?.totalCents ?? 0;

  // Previsão: as ocorrências que já existem e as que acabaram de nascer (só de contas que contam no limite).
  const criadas = await ensureOccurrences(db, householdId, ciclo);
  const contam = new Set(linhas<{ id: string }>(lido[6]).map((l) => l.id));
  const recurringCents =
    linhas<{ expected_cents: number }>(lido[5]).reduce((soma, o) => soma + o.expected_cents, 0) +
    criadas.filter((o) => contam.has(o.fixedBillId)).reduce((soma, o) => soma + o.expectedCents, 0);

  const pct = percentuais(gravada ? atual : (primeira<Pcts>(lido[2]) ?? atual));
  const limite = spendLimitCents(prevIncomeCents, limitPct(pct));
  const meta = dailyTargetCents(limite, recurringCents, totalDays(ciclo));
  const fotografia: Fotografia = {
    prevIncomeCents,
    spendLimitCents: limite,
    recurringCents,
    dailyTargetCents: meta,
    targetComputedOn: atual.target_computed_on,
    pct,
  };

  if (gravada) {
    if (prevIncomeCents === atual.prev_income_cents && recurringCents === atual.recurring_cents) {
      return { cycle: ciclo, snapshot: fotografia, provisional: false };
    }
    await db.$client
      .prepare(
        `UPDATE cycles SET prev_income_cents = ?, spend_limit_cents = ?, recurring_cents = ?, daily_target_cents = ?,
           target_computed_on = ? WHERE household_id = ? AND key = ?`,
      )
      .bind(prevIncomeCents, limite, recurringCents, meta, hoje, householdId, ciclo.key)
      .run();
    return { cycle: ciclo, snapshot: { ...fotografia, targetComputedOn: hoje }, provisional: false };
  }

  const pronta = isSnapshotReady({
    bancosAtivos: linhas<{ id: string }>(lido[3]).map((b) => b.id),
    execucoes: linhas<{ bank_item_id: string; started_at: string; finished_at: string | null }>(lido[4]).map(
      (e) => ({ bankItemId: e.bank_item_id, startedAt: e.started_at, finishedAt: e.finished_at }),
    ),
    startsOn: ciclo.startsOn,
    dayIndex: dayIndex(hoje, ciclo),
    now,
  });
  if (!pronta) return { cycle: ciclo, snapshot: fotografia, provisional: true };

  const comandos = [
    db.$client
      .prepare(
        `UPDATE cycles SET prev_income_cents = ?, spend_limit_cents = ?, recurring_cents = ?, daily_target_cents = ?,
           target_computed_on = ?, pct_fixed = ?, pct_comfort = ?, pct_education = ?, pct_extras = ?, pct_goals = ?,
           pct_pleasures = ? WHERE household_id = ? AND key = ? AND target_computed_on IS NULL`,
      )
      .bind(
        prevIncomeCents,
        limite,
        recurringCents,
        meta,
        hoje,
        pct.fixos,
        pct.conforto,
        pct.educacao,
        pct.extras,
        pct.metas,
        pct.prazeres,
        householdId,
        ciclo.key,
      ),
  ];
  if (anterior && renda) {
    // O previsto de cada renda do ciclo anterior fica congelado na primeira gravação (o recálculo não o regrava).
    const previstos: Record<string, number> = {};
    for (const r of renda.fixedIncomes) if (r.expectedBrlCents !== null) previstos[r.id] = r.expectedBrlCents;
    comandos.push(
      db.$client
        .prepare(
          "UPDATE cycles SET income_snapshot_json = ? WHERE household_id = ? AND key = ? AND income_snapshot_json IS NULL",
        )
        .bind(JSON.stringify(previstos), householdId, anterior.key),
    );
  }
  await db.$client.batch(comandos);
  return { cycle: ciclo, snapshot: { ...fotografia, targetComputedOn: hoje }, provisional: false };
}
