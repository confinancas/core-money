import {
  type ReciboDaRenda,
  type RendaDoCiclo,
  type RendaDoCicloResposta,
  type RendaNoCiclo,
  summarizeCycleIncome,
  ultimaCotacao,
} from "../../shared/income";
import type { Db } from "../db/client";

// Renda do ciclo (TASK-0902): um lote de cinco leituras (o ciclo, as rendas do ciclo, os recebimentos com a transação,
// a soma da variável e as despesas pagas direto de cada renda) e a conta pura de src/shared/income.ts. Nada de soma por JavaScript sobre o lar inteiro: só o
// que é do ciclo entra nas leituras.

const SQL_CICLO =
  "SELECT key, starts_on, ends_on, income_snapshot_json FROM cycles WHERE household_id = ? AND key = ?";

// Rendas ativas, e as arquivadas que têm recebimento no ciclo (o que já foi recebido continua contando no seu ciclo).
const SQL_RENDAS = `SELECT f.id AS id, f.name AS name, f.currency AS currency, f.amount_cents AS amount_cents,
    f.usual_day AS usual_day, f.arrival AS arrival, f.statement_text AS statement_text,
    f.kept_usd_is_investment AS kept_usd_is_investment
  FROM fixed_incomes AS f
  WHERE f.household_id = ? AND (f.archived_at IS NULL OR f.id IN (
    SELECT r.fixed_income_id FROM fixed_income_receipts AS r WHERE r.cycle_key = ?))
  ORDER BY f.name COLLATE NOCASE`;

// O valor de um recebimento (o da transação, quando há) e a parte extra dele, que nunca passa do valor.
const VALOR_DO_RECEBIMENTO =
  "(CASE WHEN r.transaction_id IS NULL THEN r.amount_cents ELSE t.amount_cents END)";
export const EXTRA_DO_RECEBIMENTO = `MIN(r.extra_cents, ${VALOR_DO_RECEBIMENTO})`;
export const SALARIO_DO_RECEBIMENTO = `(${VALOR_DO_RECEBIMENTO} - ${EXTRA_DO_RECEBIMENTO})`;

const SQL_RECEBIMENTOS = `SELECT r.id AS id, r.fixed_income_id AS fixed_income_id, r.received_on AS received_on,
    ${VALOR_DO_RECEBIMENTO} AS amount_cents, ${EXTRA_DO_RECEBIMENTO} AS extra_cents,
    t.original_description AS original_description,
    r.transaction_id AS transaction_id, r.confirmed_by AS confirmed_by,
    r.fx_rate AS fx_rate, r.fx_date AS fx_date, t.movement AS movement, t.custom_name AS custom_name,
    t.counterparty_name AS counterparty_name, bi.institution_name AS card_institution
  FROM fixed_income_receipts AS r
  JOIN fixed_incomes AS f ON f.id = r.fixed_income_id AND f.household_id = ?
  LEFT JOIN transactions AS t ON t.id = r.transaction_id
  LEFT JOIN cards AS c ON c.id = t.card_id
  LEFT JOIN bank_items AS bi ON bi.id = c.bank_item_id
  WHERE r.cycle_key = ?
    AND (r.transaction_id IS NULL OR (t.hidden = 0 AND t.removed_at IS NULL))
  ORDER BY r.received_on, r.id`;

const SQL_VARIAVEL = `SELECT COALESCE(SUM(amount_cents), 0) AS total FROM transactions
  WHERE household_id = ? AND cycle_key = ? AND hidden = 0 AND removed_at IS NULL
    AND (income_kind = 'variavel' OR (income_kind IS NULL AND movement = 'rendimento'))`;

// Despesas pagas direto de cada renda (TASK-0223): saídas com fixed_income_id, por ciclo.
export const sqlPagoDaRenda = (
  ciclos: string,
) => `SELECT fixed_income_id, cycle_key, -SUM(amount_cents) AS cents FROM transactions
  WHERE household_id = ? AND cycle_key IN (${ciclos}) AND amount_cents < 0 AND fixed_income_id IS NOT NULL
    AND hidden = 0 AND removed_at IS NULL
  GROUP BY fixed_income_id, cycle_key`;
export type LinhaDePago = { fixed_income_id: string; cycle_key: string; cents: number };

export type { ReciboDaRenda, RendaDoCiclo, RendaDoCicloResposta };

type LinhaDeRenda = {
  id: string;
  name: string;
  currency: string;
  amount_cents: number;
  usual_day: number;
  arrival: string;
  statement_text: string | null;
  kept_usd_is_investment: number;
};

type LinhaDeRecebimento = {
  id: string;
  fixed_income_id: string;
  received_on: string;
  amount_cents: number;
  extra_cents: number;
  original_description: string | null;
  transaction_id: string | null;
  confirmed_by: string;
  fx_rate: number | null;
  fx_date: string | null;
  movement: string | null;
  custom_name: string | null;
  counterparty_name: string | null;
  card_institution: string | null;
};

// O previsto de cada renda gravado na fotografia (TASK-0803). Valor inválido é ignorado: vale o cálculo de hoje.
export function previstosCongelados(json: string | null): Record<string, number | undefined> {
  if (json === null) return {};
  try {
    const lido: unknown = JSON.parse(json);
    return typeof lido === "object" && lido !== null ? (lido as Record<string, number>) : {};
  } catch {
    return {};
  }
}

const quemConfirmou = (confirmadoPor: string): ReciboDaRenda["confirmedBy"] =>
  confirmadoPor === "extrato" || confirmadoPor === "regra" ? confirmadoPor : "pessoa";

export async function computeCycleIncome(
  db: Db,
  householdId: string,
  cycleKey: string,
): Promise<RendaDoCicloResposta | null> {
  const [cicloLido, rendasLidas, recebimentosLidos, variavelLida, pagoLido] = await db.$client.batch([
    db.$client.prepare(SQL_CICLO).bind(householdId, cycleKey),
    db.$client.prepare(SQL_RENDAS).bind(householdId, cycleKey),
    db.$client.prepare(SQL_RECEBIMENTOS).bind(householdId, cycleKey),
    db.$client.prepare(SQL_VARIAVEL).bind(householdId, cycleKey),
    db.$client.prepare(sqlPagoDaRenda("?")).bind(householdId, cycleKey),
  ]);
  const ciclo = (cicloLido?.results ?? [])[0] as
    | { key: string; starts_on: string; ends_on: string; income_snapshot_json: string | null }
    | undefined;
  if (!ciclo) return null;
  const congelados = previstosCongelados(ciclo.income_snapshot_json);

  const recebimentos = (recebimentosLidos?.results ?? []) as LinhaDeRecebimento[];
  const porRenda = new Map<string, LinhaDeRecebimento[]>();
  for (const recebimento of recebimentos) {
    const grupo = porRenda.get(recebimento.fixed_income_id) ?? [];
    grupo.push(recebimento);
    porRenda.set(recebimento.fixed_income_id, grupo);
  }

  const pago = new Map(
    ((pagoLido?.results ?? []) as LinhaDePago[]).map((linha) => [linha.fixed_income_id, linha.cents]),
  );

  const rendas = (rendasLidas?.results ?? []) as LinhaDeRenda[];
  const entradas: RendaNoCiclo[] = rendas.map((renda) => {
    const grupo = porRenda.get(renda.id) ?? [];
    const comCotacao = grupo.find((recebimento) => recebimento.fx_rate !== null);
    return {
      id: renda.id,
      currency: renda.currency === "USD" ? "USD" : "BRL",
      amountCents: renda.amount_cents,
      keptUsdIsInvestment: renda.kept_usd_is_investment === 1,
      recebidoCents: grupo.reduce((soma, r) => soma + r.amount_cents - r.extra_cents, 0),
      recebimentos: grupo.length,
      fxRate: comCotacao?.fx_rate ?? null,
      previstoCongeladoCents: congelados[renda.id],
      pagoCents: pago.get(renda.id) ?? 0,
    };
  });

  const variavel = (variavelLida?.results?.[0] as { total?: number } | undefined)?.total ?? 0;
  // O extra de um salário (13º, PLR) soma na variável: conta na renda do ciclo, não no salário.
  const extras = recebimentos.reduce((soma, r) => soma + r.extra_cents, 0);
  const resumo = summarizeCycleIncome(entradas, variavel + extras);
  const resumoPorId = new Map(resumo.fixedIncomes.map((item) => [item.id, item]));

  const fixedIncomes = rendas.map((renda): RendaDoCiclo => {
    const grupo = porRenda.get(renda.id) ?? [];
    const item = resumoPorId.get(renda.id);
    const comCotacao = grupo.find((recebimento) => recebimento.fx_rate !== null);
    const fx =
      comCotacao && comCotacao.fx_rate !== null && comCotacao.fx_date !== null
        ? ultimaCotacao(comCotacao.fx_rate, comCotacao.fx_date)
        : null;
    return {
      id: renda.id,
      name: renda.name,
      currency: renda.currency === "USD" ? "USD" : "BRL",
      amountCents: renda.amount_cents,
      usualDay: renda.usual_day,
      arrival: renda.arrival,
      statementText: renda.statement_text,
      keptUsdIsInvestment: renda.currency === "USD" && renda.kept_usd_is_investment === 1,
      received: item?.received ?? false,
      expectedBrlCents: item?.expectedBrlCents ?? null,
      broughtCents: item?.broughtCents ?? 0,
      keptCents: item?.keptCents ?? 0,
      paidCents: pago.get(renda.id) ?? 0,
      fx,
      fxPending: item?.fxPending ?? false,
      receipts: grupo.map(
        (recebimento): ReciboDaRenda => ({
          id: recebimento.id,
          receivedOn: recebimento.received_on,
          amountCents: recebimento.amount_cents,
          extraCents: recebimento.extra_cents,
          confirmedBy: quemConfirmou(recebimento.confirmed_by),
          manual: recebimento.transaction_id === null,
          transactionId: recebimento.transaction_id,
          movement: recebimento.movement,
          customName: recebimento.custom_name,
          counterpartyName: recebimento.counterparty_name,
          originalDescription: recebimento.original_description,
          cardInstitution: recebimento.card_institution,
        }),
      ),
    };
  });

  return {
    cycleKey: ciclo.key,
    startsOn: ciclo.starts_on,
    endsOn: ciclo.ends_on,
    totalCents: resumo.totalCents,
    brazilSalariesCents: resumo.brazilSalariesCents,
    variableCents: resumo.variableCents,
    keptUsdInvestedCents: resumo.keptUsdInvestedCents,
    paidFromUsdCents: resumo.paidFromUsdCents,
    fixedIncomes,
  };
}
