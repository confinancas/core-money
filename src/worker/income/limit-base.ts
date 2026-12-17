import {
  CICLOS_DA_BASE,
  type LimitBasis,
  mediaDosCiclos,
  type RendaNoCiclo,
  summarizeCycleIncome,
} from "../../shared/income";
import type { Db } from "../db/client";
import {
  type LinhaDePago,
  previstosCongelados,
  SALARIO_DO_RECEBIMENTO,
  sqlPagoDaRenda,
} from "./cycle-income";

// Base do limite de um ciclo (TASK-0219): só os salários, sem os extras e sem a renda variável, cada um pela conta que
// o casal escolheu (último ciclo, média de 3 ou de 12). Do salário em dólar sai o que pagou despesas direto dele
// (TASK-0223). Um lote de quatro leituras, só dos 12 ciclos anteriores.

const CICLOS_ANTERIORES = "FROM cycles WHERE household_id = ? AND key < ? ORDER BY key DESC LIMIT 12";
const SQL_CICLOS = `SELECT key, income_snapshot_json ${CICLOS_ANTERIORES}`;

const SQL_RENDAS = `SELECT id, currency, amount_cents, kept_usd_is_investment, limit_basis,
    archived_at IS NOT NULL AS arquivada
  FROM fixed_incomes WHERE household_id = ?`;

const SQL_RECEBIDO = `SELECT r.fixed_income_id AS fixed_income_id, r.cycle_key AS cycle_key, COUNT(*) AS n,
    SUM(${SALARIO_DO_RECEBIMENTO}) AS cents, MAX(r.fx_rate) AS fx_rate
  FROM fixed_income_receipts AS r
  JOIN fixed_incomes AS f ON f.id = r.fixed_income_id AND f.household_id = ?
  LEFT JOIN transactions AS t ON t.id = r.transaction_id
  WHERE r.cycle_key IN (SELECT key ${CICLOS_ANTERIORES})
    AND (r.transaction_id IS NULL OR (t.hidden = 0 AND t.removed_at IS NULL))
  GROUP BY r.fixed_income_id, r.cycle_key`;

type LinhaDeRenda = {
  id: string;
  currency: string;
  amount_cents: number;
  kept_usd_is_investment: number;
  limit_basis: string;
  arquivada: number;
};
type LinhaDeRecebido = {
  fixed_income_id: string;
  cycle_key: string;
  n: number;
  cents: number;
  fx_rate: number | null;
};

export type BaseDaRenda = {
  id: string;
  basis: LimitBasis;
  baseCents: number;
  // O que o salário contou em cada ciclo, do mais antigo ao mais novo; nulo é ciclo sem recebimento.
  porCiclo: (number | null)[];
};

export type BaseDoLimite = {
  totalCents: number;
  rendas: BaseDaRenda[];
  // Previsto em reais de cada renda no ciclo anterior, para a fotografia congelar.
  previstosDoAnterior: Record<string, number>;
};

export async function computeLimitBase(db: Db, householdId: string, cycleKey: string): Promise<BaseDoLimite> {
  const [ciclosLidos, rendasLidas, recebidoLido, pagoLido] = await db.$client.batch([
    db.$client.prepare(SQL_CICLOS).bind(householdId, cycleKey),
    db.$client.prepare(SQL_RENDAS).bind(householdId),
    db.$client.prepare(SQL_RECEBIDO).bind(householdId, householdId, cycleKey),
    db.$client
      .prepare(sqlPagoDaRenda(`SELECT key ${CICLOS_ANTERIORES}`))
      .bind(householdId, householdId, cycleKey),
  ]);
  const ciclos = ((ciclosLidos?.results ?? []) as { key: string; income_snapshot_json: string | null }[])
    .reverse()
    .map((ciclo) => ({ key: ciclo.key, previstos: previstosCongelados(ciclo.income_snapshot_json) }));
  const recebido = new Map(
    ((recebidoLido?.results ?? []) as LinhaDeRecebido[]).map((linha) => [
      `${linha.fixed_income_id}|${linha.cycle_key}`,
      linha,
    ]),
  );

  const pago = new Map(
    ((pagoLido?.results ?? []) as LinhaDePago[]).map((linha) => [
      `${linha.fixed_income_id}|${linha.cycle_key}`,
      linha.cents,
    ]),
  );

  const previstosDoAnterior: Record<string, number> = {};
  const rendas = ((rendasLidas?.results ?? []) as LinhaDeRenda[]).map((renda): BaseDaRenda => {
    const porCiclo = ciclos.map((ciclo, indice) => {
      const linha = recebido.get(`${renda.id}|${ciclo.key}`);
      const noCiclo: RendaNoCiclo = {
        id: renda.id,
        currency: renda.currency === "USD" ? "USD" : "BRL",
        amountCents: renda.amount_cents,
        keptUsdIsInvestment: renda.kept_usd_is_investment === 1,
        recebidoCents: linha?.cents ?? 0,
        recebimentos: linha?.n ?? 0,
        fxRate: linha?.fx_rate ?? null,
        previstoCongeladoCents: ciclo.previstos[renda.id],
        pagoCents: pago.get(`${renda.id}|${ciclo.key}`) ?? 0,
      };
      const resumo = summarizeCycleIncome([noCiclo], 0).fixedIncomes[0];
      const existia = renda.arquivada === 0 || linha !== undefined;
      if (indice === ciclos.length - 1 && existia && resumo && resumo.expectedBrlCents !== null) {
        previstosDoAnterior[renda.id] = resumo.expectedBrlCents;
      }
      return linha === undefined ? null : (resumo?.contribuiCents ?? 0);
    });
    const basis = renda.limit_basis as LimitBasis;
    // Renda excluída não segue na média: vale só o que caiu no ciclo anterior.
    const baseCents = mediaDosCiclos(porCiclo, renda.arquivada === 1 ? 1 : CICLOS_DA_BASE[basis]);
    return { id: renda.id, basis, baseCents, porCiclo };
  });

  return {
    totalCents: rendas.reduce((soma, renda) => soma + renda.baseCents, 0),
    rendas,
    previstosDoAnterior,
  };
}
