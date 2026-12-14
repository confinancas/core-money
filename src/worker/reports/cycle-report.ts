import type { RelatorioDoCiclo, TipoDoRelatorio } from "../../shared/api/reports";
import { todayInSaoPaulo } from "../../shared/cycle";
import { formatMoney } from "../../shared/money";
import { displayName } from "../../shared/transactions/display-name";
import { PENDING_SQL } from "../categorization/queue-query";
import { COUNTS_SQL, CYCLE_OUTFLOW_SQL } from "../cycle/predicates";
import type { Db } from "../db/client";
import { computeCycleIncome } from "../income/cycle-income";
import { SQL_PIX_MAIORES, SQL_PIX_TOTAL } from "./pix";

// Relatório do ciclo fechado (TASK-1001; também usado pela TASK-1002). Uma ida ao D1 para a lista dos ciclos válidos,
// outra para a renda (TASK-0902) e um db.batch() de consultas agregadas. O TypeScript só junta linhas já somadas.

// A ordem do relatório (a do protótipo): Metas antes de Prazeres.
const ORDEM: readonly TipoDoRelatorio[] = [
  "fixos",
  "conforto",
  "educacao",
  "extras",
  "metas",
  "prazeres",
  "investimentos",
];
const COLUNA_DO_PLANO = {
  fixos: "pct_fixed",
  conforto: "pct_comfort",
  educacao: "pct_education",
  extras: "pct_extras",
  metas: "pct_goals",
  prazeres: "pct_pleasures",
} as const;

export const GASTOU_SQL = `(${CYCLE_OUTFLOW_SQL}) AND COALESCE(t.spend_type, 'prazeres') <> 'investimentos'`;

// Ciclos fechados do lar com ao menos uma transação que conta.
const SQL_VALIDOS = `SELECT c.key AS key, c.starts_on AS starts_on, c.ends_on AS ends_on, c.recurring_cents AS recurring_cents
  FROM cycles AS c WHERE c.household_id = ? AND c.ends_on < ?
    AND EXISTS (SELECT 1 FROM transactions AS t WHERE t.household_id = c.household_id AND t.cycle_key = c.key AND ${COUNTS_SQL})
  ORDER BY c.key`;

// Plano da fotografia do ciclo (TASK-0803); sem ela (pct_* nulo), os percentuais atuais do lar.
const SQL_PLANO = `SELECT COALESCE(c.pct_fixed, h.pct_fixed) AS pct_fixed, COALESCE(c.pct_comfort, h.pct_comfort) AS pct_comfort, COALESCE(c.pct_education, h.pct_education) AS pct_education, COALESCE(c.pct_extras, h.pct_extras) AS pct_extras, COALESCE(c.pct_goals, h.pct_goals) AS pct_goals, COALESCE(c.pct_pleasures, h.pct_pleasures) AS pct_pleasures
  FROM households AS h LEFT JOIN cycles AS c ON c.household_id = h.id AND c.key = ? WHERE h.id = ?`;

const SQL_TIPOS = `SELECT COALESCE(t.spend_type, 'prazeres') AS type, -SUM(t.amount_cents) AS cents
  FROM transactions AS t WHERE t.household_id = ? AND t.cycle_key = ? AND ${GASTOU_SQL} GROUP BY 1`;

const SQL_CARTAO = `SELECT COALESCE(-SUM(t.amount_cents), 0) AS cents FROM transactions AS t
  WHERE t.household_id = ? AND t.cycle_key = ? AND (${COUNTS_SQL}) AND t.card_id IS NOT NULL
    AND t.movement IN ('compra', 'estorno')`;

// Mãe, filha e três recortes (ciclo, anterior, ano) numa só leitura. Sem categoria fica fora da lista.
const SQL_CATEGORIAS = `SELECT COALESCE(cat.parent_id, cat.id) AS parent_id, cat.id AS category_id,
    p.name AS parent_name, cat.name AS category_name,
    -SUM(CASE WHEN t.cycle_key = ? THEN t.amount_cents ELSE 0 END) AS cur,
    -SUM(CASE WHEN t.cycle_key = ? THEN t.amount_cents ELSE 0 END) AS prev,
    -SUM(CASE WHEN t.cycle_key >= ? THEN t.amount_cents ELSE 0 END) AS year
  FROM transactions AS t
  JOIN categories AS cat ON cat.id = t.category_id AND cat.household_id = t.household_id
  JOIN categories AS p ON p.id = COALESCE(cat.parent_id, cat.id) AND p.household_id = t.household_id
  WHERE t.household_id = ? AND t.cycle_key >= ? AND t.cycle_key <= ? AND ${GASTOU_SQL}
  GROUP BY COALESCE(cat.parent_id, cat.id), cat.id`;

const SQL_CARTOES_NO_ANO = `SELECT t.card_id AS card_id, t.cycle_key AS cycle_key, bi.institution_name AS bank,
    c.last4 AS last4, -SUM(t.amount_cents) AS cents
  FROM transactions AS t JOIN cards AS c ON c.id = t.card_id JOIN bank_items AS bi ON bi.id = c.bank_item_id
  WHERE t.household_id = ? AND t.cycle_key >= ? AND t.cycle_key <= ? AND (${COUNTS_SQL})
    AND t.card_id IS NOT NULL AND t.movement IN ('compra', 'estorno')
  GROUP BY t.card_id, t.cycle_key`;

const SQL_REVISAR = `SELECT COUNT(*) AS n FROM transactions AS t WHERE ${PENDING_SQL} AND t.cycle_key = ?`;

const SQL_CONTAS = `SELECT b.id AS id, b.name AS name, o.id AS occurrence_id, o.status AS status,
    COALESCE(o.expected_cents, 0) AS projected,
    (SELECT COUNT(*) FROM transactions AS t WHERE t.household_id = b.household_id AND t.fixed_bill_id = b.id
       AND t.cycle_key = ? AND ${COUNTS_SQL}) AS linked_n,
    COALESCE((SELECT -SUM(t.amount_cents) FROM transactions AS t WHERE t.household_id = b.household_id
       AND t.fixed_bill_id = b.id AND t.cycle_key = ? AND ${COUNTS_SQL}), 0) AS linked_cents
  FROM fixed_bills AS b LEFT JOIN fixed_bill_occurrences AS o ON o.fixed_bill_id = b.id AND o.cycle_key = ?
  WHERE b.household_id = ? AND COALESCE(b.spend_type, 'prazeres') NOT IN ('metas', 'investimentos')
    AND (b.archived_at IS NULL OR o.id IS NOT NULL)
  ORDER BY b.name COLLATE NOCASE, b.id`;

// Resumo do mês pela IA (TASK-1002): o texto e a análise dos tipos, já validados pelo job.
const SQL_RESUMO = `SELECT text, data_json FROM insights WHERE household_id = ? AND kind = 'mes' AND cycle_key = ?
  ORDER BY local_date DESC LIMIT 1`;

const linhas = <T>(r: D1Result<unknown> | undefined): T[] => (r?.results ?? []) as T[];

export type CicloValido = { key: string; startsOn: string; endsOn: string; recurringCents: number | null };

// Os ciclos que podem ter relatório (fechados e com transação), do mais antigo ao mais novo.
export async function listValidCycles(db: Db, householdId: string, hoje: string): Promise<CicloValido[]> {
  const lidas = await db.$client.prepare(SQL_VALIDOS).bind(householdId, hoje).all();
  return linhas<{ key: string; starts_on: string; ends_on: string; recurring_cents: number | null }>(
    lidas,
  ).map((l) => ({ key: l.key, startsOn: l.starts_on, endsOn: l.ends_on, recurringCents: l.recurring_cents }));
}

// Chaves AAAA-MM de AAAA-01 até a do ciclo.
function mesesDoAno(key: string): string[] {
  const ano = key.slice(0, 4);
  const ate = Number(key.slice(5, 7));
  return Array.from({ length: ate }, (_, i) => `${ano}-${String(i + 1).padStart(2, "0")}`);
}

// O texto só vale enquanto os totais gravados com ele (entrou e gastou) forem os atuais do relatório.
function resumoDaIa(
  l: { text: string | null; data_json: string | null } | undefined,
  totais: { incomeCents: number; spentCents: number },
): RelatorioDoCiclo["aiSummary"] {
  if (l === undefined || l.text === null || l.data_json === null) return null;
  try {
    const j = JSON.parse(l.data_json) as {
      typesText?: unknown;
      numbers?: { entrou?: unknown; gastou?: unknown };
    };
    const bate =
      j.numbers?.entrou === formatMoney(totais.incomeCents, "none") &&
      j.numbers?.gastou === formatMoney(totais.spentCents, "none");
    return bate && typeof j.typesText === "string" ? { text: l.text, typesText: j.typesText } : null;
  } catch {
    return null;
  }
}

// null: o ciclo não existe, não fechou ou não tem transação (a rota responde 404 ciclo_indisponivel). Sem chave, o último.
export async function buildCycleReport(
  db: Db,
  householdId: string,
  cycleKey: string | null,
  now: Date = new Date(),
): Promise<RelatorioDoCiclo | null> {
  const validos = await listValidCycles(db, householdId, todayInSaoPaulo(now));
  const indice = cycleKey === null ? validos.length - 1 : validos.findIndex((v) => v.key === cycleKey);
  const ciclo = validos[indice];
  if (ciclo === undefined) return null;
  const key = ciclo.key;
  const prevKey = validos[indice - 1]?.key ?? null;
  const nextKey = validos[indice + 1]?.key ?? null;
  const inicioDoAno = `${key.slice(0, 4)}-01`;
  const ciclosDoAno = Math.max(1, validos.filter((v) => v.key >= inicioDoAno && v.key <= key).length);
  const menorChave = prevKey !== null && prevKey < inicioDoAno ? prevKey : inicioDoAno;
  const c = db.$client;

  const [renda, lote] = await Promise.all([
    computeCycleIncome(db, householdId, key),
    c.batch([
      c.prepare(SQL_PLANO).bind(key, householdId),
      c.prepare(SQL_TIPOS).bind(householdId, key),
      c.prepare(SQL_CARTAO).bind(householdId, key),
      c.prepare(SQL_PIX_TOTAL).bind(householdId, key),
      c.prepare(SQL_PIX_MAIORES).bind(householdId, key, 5),
      c.prepare(SQL_CATEGORIAS).bind(key, prevKey ?? "", inicioDoAno, householdId, menorChave, key),
      c.prepare(SQL_CARTOES_NO_ANO).bind(householdId, inicioDoAno, key),
      c.prepare(SQL_REVISAR).bind(householdId, key),
      c.prepare(SQL_CONTAS).bind(key, key, key, householdId),
      c.prepare(SQL_RESUMO).bind(householdId, key),
    ]),
  ]);
  const [lar, tipos, cartao, pix, topo, categorias, cartoes, revisar, contas, resumo] = lote;

  // Totais.
  const incomeCents = renda?.totalCents ?? 0;
  const porTipo = new Map(linhas<{ type: string; cents: number }>(tipos).map((l) => [l.type, l.cents]));
  const spentCents = [...porTipo.values()].reduce((soma, v) => soma + v, 0);
  const savedCents = incomeCents - spentCents;
  const keptUsd = renda?.keptUsdInvestedCents ?? 0;

  // Tipos de gasto.
  const plano = linhas<Record<string, number>>(lar)[0] ?? {};
  const planoDe = (tipo: TipoDoRelatorio): number =>
    tipo === "investimentos"
      ? 100 - (Object.values(COLUNA_DO_PLANO) as string[]).reduce((s, col) => s + (plano[col] ?? 0), 0)
      : (plano[COLUNA_DO_PLANO[tipo]] ?? 0);
  const spendTypes = ORDEM.map((type) => {
    const amountCents = type === "investimentos" ? savedCents : (porTipo.get(type) ?? 0);
    return {
      type,
      planPct: planoDe(type),
      amountCents,
      realizedPct: incomeCents > 0 ? Math.round((amountCents / incomeCents) * 1000) / 10 : null,
    };
  });

  // Canais.
  const cardCents = linhas<{ cents: number }>(cartao)[0]?.cents ?? 0;
  const p = linhas<{ cents: number; n: number }>(pix)[0] ?? { cents: 0, n: 0 };
  const totalCanais = cardCents + p.cents;
  const cardPct = totalCanais > 0 ? Math.round((cardCents / totalCanais) * 100) : 0;
  const pixPct = totalCanais > 0 ? 100 - cardPct : 0;
  const topPix = linhas<{
    id: string;
    custom_name: string | null;
    counterparty_name: string | null;
    original_description: string;
    movement: string;
    local_date: string;
    amount_cents: number;
    card_would_accept: number | null;
    category_name: string | null;
  }>(topo).map((l) => ({
    id: l.id,
    name: displayName({
      customName: l.custom_name,
      movement: l.movement,
      counterpartyName: l.counterparty_name,
      originalDescription: l.original_description,
    }),
    localDate: l.local_date,
    categoryName: l.category_name,
    amountCents: l.amount_cents,
    cardWouldAccept: l.card_would_accept === 1,
  }));

  // Categorias: mães com gasto no ciclo ou no anterior, da maior para a menor.
  type Mae = RelatorioDoCiclo["categories"][number];
  const maes = new Map<string, Mae>();
  const filhas = linhas<{
    parent_id: string;
    category_id: string;
    parent_name: string;
    category_name: string;
    cur: number;
    prev: number;
    year: number;
  }>(categorias);
  for (const l of filhas) {
    const mae = maes.get(l.parent_id) ?? {
      id: l.parent_id,
      name: l.parent_name,
      currentCents: 0,
      previousCents: 0,
      yearAvgCents: 0,
      children: [],
    };
    mae.currentCents += l.cur;
    mae.previousCents += l.prev;
    mae.yearAvgCents += l.year;
    maes.set(l.parent_id, mae);
  }
  for (const l of filhas) {
    const mae = maes.get(l.parent_id);
    if (mae === undefined || l.category_id === l.parent_id || l.cur <= 0) continue;
    mae.children.push({
      id: l.category_id,
      name: l.category_name,
      currentCents: l.cur,
      previousCents: l.prev,
      shareOfParentPct: mae.currentCents > 0 ? Math.round((l.cur / mae.currentCents) * 100) : 0,
    });
  }
  const categories = [...maes.values()]
    .filter((m) => m.currentCents > 0 || m.previousCents > 0)
    .map((m) => ({
      ...m,
      yearAvgCents: Math.round(m.yearAvgCents / ciclosDoAno),
      children: m.children.sort((a, b) => b.currentCents - a.currentCents),
    }))
    .sort((a, b) => b.currentCents - a.currentCents || b.previousCents - a.previousCents);

  // Cartões no ano.
  const meses = mesesDoAno(key);
  const porCartao = new Map<string, { bank: string; last4: string; byMonth: number[] }>();
  for (const l of linhas<{ card_id: string; cycle_key: string; bank: string; last4: string; cents: number }>(
    cartoes,
  )) {
    const cartaoDoAno = porCartao.get(l.card_id) ?? {
      bank: l.bank,
      last4: l.last4,
      byMonth: meses.map(() => 0),
    };
    const i = meses.indexOf(l.cycle_key);
    if (i >= 0) cartaoDoAno.byMonth[i] = (cartaoDoAno.byMonth[i] ?? 0) + l.cents;
    porCartao.set(l.card_id, cartaoDoAno);
  }
  const comGasto = [...porCartao.entries()]
    .map(([cardId, v]) => ({ cardId, ...v, totalCents: v.byMonth.reduce((s, x) => s + x, 0) }))
    .filter((v) => v.totalCents > 0)
    .sort((a, b) => b.totalCents - a.totalCents || a.cardId.localeCompare(b.cardId));
  const bancos = new Map<string, number>();
  for (const v of comGasto) bancos.set(v.bank, (bancos.get(v.bank) ?? 0) + 1);
  const cards = comGasto.map((v) => ({
    cardId: v.cardId,
    label: (bancos.get(v.bank) ?? 0) > 1 ? `${v.bank} · final ${v.last4}` : v.bank,
    totalCents: v.totalCents,
    byMonth: v.byMonth,
  }));
  const maxCents = Math.max(0, ...cards.flatMap((v) => v.byMonth));

  // Contas fixas: previsto × real.
  const itens = linhas<{
    id: string;
    name: string;
    occurrence_id: string | null;
    status: string | null;
    projected: number;
    linked_n: number;
    linked_cents: number;
  }>(contas)
    .filter((l) => l.occurrence_id !== null || l.linked_n > 0)
    .map((l) => ({
      id: l.id,
      name: l.name,
      projectedCents: l.projected,
      // Paga sem transação ligada: vale o previsto da ocorrência.
      actualCents: l.linked_n === 0 && l.status === "paga" ? l.projected : l.linked_cents,
    }));
  const fixedBills =
    itens.length === 0
      ? null
      : {
          projectedCents: ciclo.recurringCents ?? itens.reduce((s, i) => s + i.projectedCents, 0),
          actualCents: itens.reduce((s, i) => s + i.actualCents, 0),
          items: itens,
        };

  return {
    cycle: { key, startsOn: ciclo.startsOn, endsOn: ciclo.endsOn },
    prevCycleKey: prevKey,
    nextCycleKey: nextKey,
    totals: { incomeCents, spentCents, savedCents, keptUsdCents: keptUsd > 0 ? keptUsd : null },
    spendTypes,
    fixedBills,
    channels: { cardCents, pixCents: p.cents, cardPct, pixPct, pixCount: p.n },
    topPix,
    categories,
    cardsYear: { months: meses, maxCents, cards },
    toReviewCount: linhas<{ n: number }>(revisar)[0]?.n ?? 0,
    aiSummary: resumoDaIa(linhas<{ text: string | null; data_json: string | null }>(resumo)[0], {
      incomeCents,
      spentCents,
    }),
  };
}
