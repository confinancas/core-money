import { BANCO_MANUAL } from "../../shared/api/manual-expenses";
import { CARTAO_CONTA, type Gastos, type TipoDoGasto } from "../../shared/api/reports";
import { todayInSaoPaulo } from "../../shared/cycle";
import { ROTULO_DO_MOVIMENTO } from "../../shared/para-categorizar";
import { displayName } from "../../shared/transactions/display-name";
import { COUNTS_SQL } from "../cycle/predicates";
import type { Db } from "../db/client";
import { GASTOU_SQL } from "./cycle-report";

// Gastos do ciclo com filtros (TASK-0217). O predicado é o "gastou" do relatório (GASTOU_SQL): saídas que contam, sem
// Investimentos, estorno abatendo, ocultos fora. Com o tipo, o total é o do bloco "Tipos de gasto". Rota simples: uma
// leitura dos ciclos do lar (dezenas de linhas) e um lote (total do ciclo, total do ano, lista com LIMIT, cartões e
// categorias do lar), pelo índice do ciclo; nada cresce além dos doze ciclos do ano e da lista dos ciclos.

export type FiltrosDosGastos = { type: TipoDoGasto | null; categoryId: string | null; cardId: string | null };

// Ciclos já começados com ao menos uma transação que conta, do mais antigo ao mais novo. Binds: household_id, hoje.
const SQL_CICLOS = `SELECT c.key AS key, c.starts_on AS starts_on, c.ends_on AS ends_on FROM cycles AS c
  WHERE c.household_id = ? AND c.starts_on <= ?
    AND EXISTS (SELECT 1 FROM transactions AS t WHERE t.household_id = c.household_id AND t.cycle_key = c.key AND ${COUNTS_SQL})
  ORDER BY c.key`;

// Cada filtro nulo não filtra. A categoria pega a própria e as filhas. Binds: household_id, primeiro e último
// cycle_key, tipo ×2, categoria ×3, cartão ×3.
const FILTRO_SQL = `t.household_id = ? AND t.cycle_key BETWEEN ? AND ? AND ${GASTOU_SQL}
  AND (? IS NULL OR COALESCE(t.spend_type, 'prazeres') = ?)
  AND (? IS NULL OR t.category_id = ? OR t.category_id IN
    (SELECT f.id FROM categories AS f WHERE f.parent_id = ? AND f.household_id = t.household_id))
  AND (? IS NULL OR (? = '${CARTAO_CONTA}' AND t.card_id IS NULL) OR t.card_id = ?)`;

const SQL_TOTAL = `SELECT COALESCE(-SUM(t.amount_cents), 0) AS cents, COUNT(*) AS n FROM transactions AS t WHERE ${FILTRO_SQL}`;

const LIMITE_DA_LISTA = 500;
const SQL_LISTA = `SELECT t.id AS id, t.custom_name AS custom_name, t.counterparty_name AS counterparty_name,
    t.original_description AS original_description, t.movement AS movement, t.local_date AS local_date,
    t.amount_cents AS amount_cents, COALESCE(t.spend_type, 'prazeres') AS spend_type, t.card_id AS card_id,
    k.last4 AS last4, bi.institution_name AS bank, c.name AS category_name
  FROM transactions AS t
  LEFT JOIN categories AS c ON c.id = t.category_id AND c.household_id = t.household_id
  LEFT JOIN bank_items AS bi ON bi.id = t.bank_item_id
  LEFT JOIN cards AS k ON k.id = t.card_id
  WHERE ${FILTRO_SQL}
  ORDER BY t.local_date DESC, t.amount_cents ASC, t.id LIMIT ${LIMITE_DA_LISTA}`;

const SQL_CARTOES = `SELECT k.id AS id, bi.institution_name AS bank, k.last4 AS last4 FROM cards AS k
  JOIN bank_items AS bi ON bi.id = k.bank_item_id JOIN pluggy_connections AS pc ON pc.id = bi.connection_id
  WHERE pc.household_id = ? ORDER BY bi.institution_name COLLATE NOCASE, k.last4`;

// Categorias: as ativas e as arquivadas que têm transação no ciclo (para o filtro de um mês antigo). Binds: lar, lar, ciclo.
const SQL_CATEGORIAS = `SELECT c.id AS id, c.name AS name, p.name AS parent_name FROM categories AS c
  LEFT JOIN categories AS p ON p.id = c.parent_id AND p.household_id = c.household_id
  WHERE c.household_id = ? AND (c.archived_at IS NULL OR c.id IN
    (SELECT t.category_id FROM transactions AS t WHERE t.household_id = ? AND t.cycle_key = ? AND t.category_id IS NOT NULL))
  ORDER BY COALESCE(p.name, c.name) COLLATE NOCASE, c.parent_id IS NOT NULL, c.name COLLATE NOCASE`;

type Linha = {
  id: string;
  custom_name: string | null;
  counterparty_name: string | null;
  original_description: string;
  movement: string;
  local_date: string;
  amount_cents: number;
  spend_type: TipoDoGasto;
  card_id: string | null;
  last4: string | null;
  bank: string | null;
  category_name: string | null;
};

const rotuloDoCartao = (bank: string | null, last4: string | null): string =>
  [bank ?? "Cartão", last4 ? `final ${last4}` : null].filter(Boolean).join(" ");

// "Nubank final 1234" no cartão; "Pix · Inter" na conta.
export function canalDaLinha(l: Pick<Linha, "card_id" | "last4" | "bank" | "movement">): string {
  if (l.card_id !== null) return rotuloDoCartao(l.bank, l.last4);
  if (l.bank === BANCO_MANUAL) return l.bank;
  const movimento = ROTULO_DO_MOVIMENTO[l.movement] ?? (l.movement === "estorno" ? "Estorno" : "Conta");
  return l.bank ? `${movimento} · ${l.bank}` : movimento;
}

// null: ciclo inexistente, futuro, sem transação ou de outro lar (a rota responde 404). "atual": o ciclo mais novo.
export async function listCycleSpending(
  db: Db,
  householdId: string,
  cycleKey: string,
  filtros: FiltrosDosGastos,
  now: Date = new Date(),
): Promise<Gastos | null> {
  const hoje = todayInSaoPaulo(now);
  const c = db.$client;
  const lidos = await c.prepare(SQL_CICLOS).bind(householdId, hoje).all();
  const ciclos = (lidos.results ?? []) as { key: string; starts_on: string; ends_on: string }[];
  const indice =
    cycleKey === "atual" ? ciclos.length - 1 : ciclos.findIndex((ciclo) => ciclo.key === cycleKey);
  const ciclo = ciclos[indice];
  if (ciclo === undefined) return null;
  const { type, categoryId, cardId } = filtros;
  const ano = ciclo.key.slice(0, 4);
  const binds = (de: string, ate: string) => [
    householdId,
    de,
    ate,
    type,
    type,
    categoryId,
    categoryId,
    categoryId,
    cardId,
    cardId,
    cardId,
  ];
  const [total, noAno, lista, cartoes, categorias] = await c.batch([
    c.prepare(SQL_TOTAL).bind(...binds(ciclo.key, ciclo.key)),
    c.prepare(SQL_TOTAL).bind(...binds(`${ano}-01`, `${ano}-12`)),
    c.prepare(SQL_LISTA).bind(...binds(ciclo.key, ciclo.key)),
    c.prepare(SQL_CARTOES).bind(householdId),
    c.prepare(SQL_CATEGORIAS).bind(householdId, householdId, ciclo.key),
  ]);
  const t = (total?.results?.[0] ?? { cents: 0, n: 0 }) as { cents: number; n: number };
  return {
    filters: filtros,
    cycle: { key: ciclo.key, startsOn: ciclo.starts_on, endsOn: ciclo.ends_on, closed: ciclo.ends_on < hoje },
    prevCycleKey: ciclos[indice - 1]?.key ?? null,
    nextCycleKey: ciclos[indice + 1]?.key ?? null,
    totalCents: t.cents,
    count: t.n,
    year: { year: ano, totalCents: ((noAno?.results?.[0] ?? { cents: 0 }) as { cents: number }).cents },
    items: ((lista?.results ?? []) as Linha[]).map((l) => ({
      id: l.id,
      name: displayName({
        customName: l.custom_name,
        movement: l.movement,
        counterpartyName: l.counterparty_name,
        originalDescription: l.original_description,
      }),
      localDate: l.local_date,
      categoryName: l.category_name,
      spendType: l.spend_type,
      channel: canalDaLinha(l),
      amountCents: l.amount_cents,
      detailPath:
        l.movement === "pix_enviado" || l.movement === "ted_enviada" ? `/pix/${l.id}` : `/compras/${l.id}`,
    })),
    options: {
      cards: ((cartoes?.results ?? []) as { id: string; bank: string | null; last4: string }[]).map((k) => ({
        id: k.id,
        label: rotuloDoCartao(k.bank, k.last4),
      })),
      categories: (
        (categorias?.results ?? []) as { id: string; name: string; parent_name: string | null }[]
      ).map((k) => ({ id: k.id, name: k.name, parentName: k.parent_name })),
    },
  };
}
