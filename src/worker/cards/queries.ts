import type { RespostaDeCartao, RespostaDeCartoes } from "../../shared/api/cards";
import type { Ciclo } from "../../shared/cycle";
import { displayName } from "../../shared/transactions/display-name";
import type { Db } from "../db/client";
import {
  cicloDaData,
  type FaturaDoBanco,
  faturaAtual,
  type LancamentoDoBanco,
  mediaDasSeis,
  melhorDia,
  montarSerie,
  type ParcelaDaBase,
  type ParcelaMandada,
  paraCompra,
  rotuloDoCartao,
  selo,
  totalDaNovaAberta,
  type ValoresDaFatura,
  valoresDaFatura,
} from "./montagem";

// Cartões (TASK-0402): as duas rotas leem tudo num único db.batch(). Toda consulta passa pelo escopo de cartões do
// lar, porque a fatura não tem household_id: o lar vem do cartão, pela conexão. As somas vão para o SQL, sobre o
// índice transactions(card_id, bill_id) e os de bills.

const COLUNAS_DO_LANCAMENTO = `t.id AS id, t.original_description AS original_description, t.custom_name AS custom_name,
  t.movement AS movement, t.counterparty_name AS counterparty_name, t.local_date AS local_date,
  t.amount_cents AS amount_cents, t.installment_number AS installment_number, t.installment_total AS installment_total,
  t.hidden AS hidden, t.category_id AS category_id, cat.name AS category_name`;

// Escopo: os cartões conectados do lar. Com cardId, só esse cartão.
export type Escopo = { sql: string; params: unknown[] };

export function escopoDeCartoes(householdId: string, cardId?: string): Escopo {
  const porCartao = cardId === undefined ? "" : " AND c.id = ?";
  return {
    sql: `(SELECT c.id FROM cards AS c JOIN bank_items AS bi ON bi.id = c.bank_item_id JOIN pluggy_connections AS pc ON pc.id = bi.connection_id WHERE pc.household_id = ? AND bi.disconnected_at IS NULL${porCartao})`,
    params: cardId === undefined ? [householdId] : [householdId, cardId],
  };
}

const SQL_CARTOES = `SELECT c.id AS id, c.last4 AS last4, c.limit_cents AS limit_cents, c.available_cents AS available_cents,
    c.best_day AS best_day, bi.institution_name AS institution_name, bi.institution_color AS institution_color
  FROM cards AS c JOIN bank_items AS bi ON bi.id = c.bank_item_id JOIN pluggy_connections AS pc ON pc.id = bi.connection_id
  WHERE pc.household_id = ? AND bi.disconnected_at IS NULL
  ORDER BY bi.institution_name, c.last4`;

const sqlFaturas = (
  escopo: Escopo,
) => `SELECT b.id AS id, b.card_id AS card_id, b.closes_on AS closes_on, b.due_on AS due_on,
    b.status AS status, b.paid_on AS paid_on, b.cycle_key AS cycle_key
  FROM bills AS b WHERE b.card_id IN ${escopo.sql} ORDER BY b.card_id, b.closes_on`;

// Partes de cada fatura para valoresDaFatura (montagem.ts): compras visíveis e ocultas (o estorno abate), o total do
// banco da fatura anterior real (futura fora) e os pagamentos no cartão (cashback fora) entre os dois fechamentos, pela data:
// cada banco pendura o pagamento numa fatura diferente. No dia do fechamento, o crédito do valor exato da fatura é o
// pagamento dela, feito depois de fechar (vai para o ciclo seguinte); outro crédito nesse dia é antecipação.
const sqlTotais = (escopo: Escopo) => `SELECT b.id AS bill_id, b.status AS status, b.amount_cents AS banco,
    COALESCE(s.itens, 0) AS itens, COALESCE(s.ocultas, 0) AS ocultas, f.ant_valor AS saldo_anterior,
    (SELECT COALESCE(SUM(p.amount_cents), 0) FROM transactions AS p
      WHERE p.card_id = b.card_id AND p.removed_at IS NULL AND p.movement IN ('pagamento_fatura', 'pix_recebido')
        AND p.amount_cents > 0 AND ((p.local_date > f.ant_fecha AND p.local_date < b.closes_on)
          OR (p.local_date = b.closes_on AND p.amount_cents IS NOT b.amount_cents)
          OR (p.local_date = f.ant_fecha AND p.amount_cents = f.ant_valor))) AS pagos
  FROM bills AS b
  LEFT JOIN (
    SELECT t.bill_id AS bill_id, -SUM(CASE WHEN t.hidden = 0 THEN t.amount_cents ELSE 0 END) AS itens,
      -SUM(CASE WHEN t.hidden = 0 THEN 0 ELSE t.amount_cents END) AS ocultas
    FROM transactions AS t
    WHERE t.card_id IN ${escopo.sql} AND t.bill_id IS NOT NULL AND t.removed_at IS NULL AND t.movement IN ('compra', 'estorno')
    GROUP BY t.bill_id
  ) AS s ON s.bill_id = b.id
  LEFT JOIN (
    SELECT a.id AS id, LAG(a.closes_on) OVER w AS ant_fecha,
      LAG(CASE WHEN substr(a.id, 1, 5) <> 'sint:' THEN a.amount_cents END) OVER w AS ant_valor
    FROM bills AS a WHERE a.card_id IN ${escopo.sql} AND a.status <> 'futura'
    WINDOW w AS (PARTITION BY a.card_id ORDER BY a.closes_on)
  ) AS f ON f.id = b.id
  WHERE b.card_id IN ${escopo.sql}`;

// Parcelas das faturas desde 3 meses antes da última real fechada ou paga (sem real, da última fechada) até a aberta,
// também as ocultas (quem usa as trata). Quem usa fica com a última aparição de cada compra (ultimasDeCadaSerie).
// shortcut: o Pluggy pode pular a parcela de uma compra antiga em até 3 reais seguidas; se pular mais, a projeção
// some até ela voltar. Ancorar na última aparição da série se acontecer.
export const sqlParcelasDaBase = (
  escopo: Escopo,
) => `SELECT t.id AS id, b.card_id AS card_id, t.original_description AS original_description,
    t.custom_name AS custom_name, t.movement AS movement, t.counterparty_name AS counterparty_name,
    t.amount_cents AS amount_cents, t.installment_number AS installment_number, t.installment_total AS installment_total,
    t.hidden AS hidden, b.closes_on AS closes_on, t.establishment_key AS establishment_key
  FROM transactions AS t JOIN bills AS b ON b.id = t.bill_id
  WHERE b.card_id IN ${escopo.sql} AND t.removed_at IS NULL AND t.movement = 'compra' AND t.installment_total > 1
    AND b.status IN ('aberta', 'fechada', 'paga') AND b.closes_on >= COALESCE(
      (SELECT date(MAX(r.closes_on), '-3 months') FROM bills AS r WHERE r.card_id = b.card_id AND r.status IN ('fechada', 'paga')
        AND substr(r.id, 1, 5) <> 'sint:'),
      (SELECT MAX(r.closes_on) FROM bills AS r WHERE r.card_id = b.card_id AND r.status IN ('fechada', 'paga')), '')`;

// Parcelas que o banco já mandou nas faturas futuras (também as ocultas: não voltam pela projeção).
const sqlParcelasMandadas = (escopo: Escopo) => `SELECT b.card_id AS card_id, b.closes_on AS closes_on,
    t.original_description AS original_description, t.custom_name AS custom_name, t.movement AS movement,
    t.counterparty_name AS counterparty_name, t.installment_number AS installment_number,
    t.installment_total AS installment_total, t.establishment_key AS establishment_key,
    t.amount_cents AS amount_cents, t.hidden AS hidden
  FROM transactions AS t JOIN bills AS b ON b.id = t.bill_id
  WHERE b.card_id IN ${escopo.sql} AND b.status = 'futura' AND t.removed_at IS NULL AND t.movement = 'compra'
    AND t.installment_total > 1`;

const SQL_CALENDARIO = `SELECT k.key AS key, k.starts_on AS starts_on, k.ends_on AS ends_on FROM cycles AS k
  WHERE k.household_id = ? ORDER BY k.starts_on`;

const SQL_DIA_DO_LAR = `SELECT cycle_start_day FROM households WHERE id = ?`;

// Compras e estornos desde o início do ciclo anterior até hoje, da mais nova para a mais velha, até 10. O início é o
// menor dos dois últimos ciclos que começaram até hoje (o atual e o anterior); sem calendário, a lista fica vazia. O
// teto "até hoje" deixa de fora a parcela com data futura que o banco manda adiantada numa fatura futura: ela continua
// nos totais e na projeção, só não entra na lista. Usa o índice transactions_card_local_date_idx.
const sqlRecentes = (escopo: Escopo) => `SELECT ${COLUNAS_DO_LANCAMENTO}, t.card_id AS card_id,
    bi.institution_name AS institution_name, c.last4 AS last4
  FROM transactions AS t JOIN cards AS c ON c.id = t.card_id JOIN bank_items AS bi ON bi.id = c.bank_item_id
    LEFT JOIN categories AS cat ON cat.id = t.category_id AND cat.household_id = ?
  WHERE t.card_id IN ${escopo.sql} AND t.removed_at IS NULL AND t.movement IN ('compra', 'estorno')
    AND t.local_date >= (SELECT MIN(k.starts_on) FROM (SELECT k.starts_on AS starts_on FROM cycles AS k
      WHERE k.household_id = ? AND k.starts_on <= ? ORDER BY k.starts_on DESC LIMIT 2) AS k)
    AND t.local_date <= ?
  ORDER BY t.local_date DESC, t.occurred_at DESC, t.id DESC LIMIT 10`;

// Compras e estornos da fatura aberta do cartão, com os ocultos (a tela mostra os dois).
const sqlAbertas = (escopo: Escopo) => `SELECT ${COLUNAS_DO_LANCAMENTO}
  FROM transactions AS t LEFT JOIN categories AS cat ON cat.id = t.category_id AND cat.household_id = ?
  WHERE t.card_id IN ${escopo.sql} AND t.removed_at IS NULL AND t.movement IN ('compra', 'estorno')
    AND t.bill_id IN (SELECT b.id FROM bills AS b WHERE b.card_id = ? AND b.status = 'aberta')
  ORDER BY t.occurred_at DESC, t.id DESC`;

type LinhaDeCartao = {
  id: string;
  last4: string;
  limit_cents: number | null;
  available_cents: number | null;
  best_day: number | null;
  institution_name: string;
  institution_color: string | null;
};
type LinhaDeFatura = {
  id: string;
  card_id: string;
  closes_on: string;
  due_on: string | null;
  status: string;
  paid_on: string | null;
  cycle_key: string | null;
};
type LinhaDeLancamento = {
  id: string;
  original_description: string;
  custom_name: string | null;
  movement: string;
  counterparty_name: string | null;
  local_date: string;
  amount_cents: number;
  installment_number: number | null;
  installment_total: number | null;
  hidden: number;
  category_id: string | null;
  category_name: string | null;
  card_id?: string;
  institution_name?: string;
  last4?: string;
};
type LinhaDeParcela = {
  id: string;
  card_id: string;
  original_description: string;
  custom_name: string | null;
  movement: string;
  counterparty_name: string | null;
  amount_cents: number;
  installment_number: number;
  installment_total: number;
  hidden: number;
  establishment_key: string | null;
  closes_on: string;
};
type LinhaDeMandada = Omit<LinhaDeParcela, "id">;
type LinhaDeTotal = {
  bill_id: string;
  status: string;
  banco: number | null;
  itens: number;
  ocultas: number;
  saldo_anterior: number | null;
  pagos: number;
};
type LinhaDeCiclo = { key: string; starts_on: string; ends_on: string };

function linhas<T>(resultado: D1Result<unknown> | undefined): T[] {
  return (resultado?.results ?? []) as T[];
}

function lancamentoDe(linha: LinhaDeLancamento): LancamentoDoBanco {
  return {
    id: linha.id,
    originalDescription: linha.original_description,
    customName: linha.custom_name,
    movement: linha.movement,
    counterpartyName: linha.counterparty_name,
    localDate: linha.local_date,
    amountCents: linha.amount_cents,
    installmentNumber: linha.installment_number,
    installmentTotal: linha.installment_total,
    hidden: linha.hidden === 1,
    categoryName: linha.category_name,
    uncategorized: linha.category_id === null,
  };
}

// Rótulo de cada cartão: o banco, e o final junto quando o lar tem dois cartões do mesmo banco.
function rotulosDosCartoes(cartoes: readonly LinhaDeCartao[]): Map<string, string> {
  const contagem = new Map<string, number>();
  for (const cartao of cartoes) {
    contagem.set(cartao.institution_name, (contagem.get(cartao.institution_name) ?? 0) + 1);
  }
  return new Map(
    cartoes.map((cartao) => [
      cartao.id,
      rotuloDoCartao(cartao.institution_name, cartao.last4, (contagem.get(cartao.institution_name) ?? 0) > 1),
    ]),
  );
}

function faturasDe(linhasDeFatura: readonly LinhaDeFatura[]): FaturaDoBanco[] {
  return linhasDeFatura.map((linha) => ({
    id: linha.id,
    cardId: linha.card_id,
    closesOn: linha.closes_on,
    dueOn: linha.due_on,
    status: linha.status,
    paidOn: linha.paid_on,
    cycleKey: linha.cycle_key,
  }));
}

const nomeDaLinha = (linha: Omit<LinhaDeParcela, "id">): string =>
  displayName({
    customName: linha.custom_name,
    movement: linha.movement,
    counterpartyName: linha.counterparty_name,
    originalDescription: linha.original_description,
  });

function parcelasDe(linhasDeParcela: readonly LinhaDeParcela[]): (ParcelaDaBase & { cardId: string })[] {
  return linhasDeParcela.map((linha) => ({
    cardId: linha.card_id,
    closesOn: linha.closes_on,
    name: nomeDaLinha(linha),
    installmentNumber: linha.installment_number,
    installmentTotal: linha.installment_total,
    amountCents: linha.amount_cents,
    hidden: linha.hidden === 1,
    key: linha.establishment_key ?? nomeDaLinha(linha),
  }));
}

// O nome traz a marca da parcela ("LOJA 02/10") e muda entre as faturas: a chave é o estabelecimento, como na base.
function mandadasDe(linhasDeMandada: readonly LinhaDeMandada[]): (ParcelaMandada & { cardId: string })[] {
  return linhasDeMandada.map((linha) => ({
    cardId: linha.card_id,
    closesOn: linha.closes_on,
    installmentNumber: linha.installment_number,
    installmentTotal: linha.installment_total,
    key: linha.establishment_key ?? nomeDaLinha(linha),
    amountCents: linha.hidden === 1 ? 0 : Math.abs(linha.amount_cents),
  }));
}

function totaisDe(linhasDeTotal: readonly LinhaDeTotal[]): Map<string, ValoresDaFatura> {
  return new Map(
    linhasDeTotal.map((linha) => [
      linha.bill_id,
      valoresDaFatura({
        id: linha.bill_id,
        status: linha.status,
        bancoCents: linha.banco,
        itensCents: linha.itens,
        ocultasCents: linha.ocultas,
        pagosCents: linha.pagos,
        saldoAnteriorCents: linha.saldo_anterior,
      }),
    ]),
  );
}

function calendarioDe(linhasDeCiclo: readonly LinhaDeCiclo[]): Ciclo[] {
  return linhasDeCiclo.map((linha) => ({ key: linha.key, startsOn: linha.starts_on, endsOn: linha.ends_on }));
}

const DIA_PADRAO_DO_LAR = 11;

// GET /api/cards: os cartões do lar, o total das faturas abertas, as parcelas futuras e as últimas compras.
export async function lerCartoes(db: Db, householdId: string, hoje: string): Promise<RespostaDeCartoes> {
  const escopo = escopoDeCartoes(householdId);
  const resultados = await db.$client.batch([
    db.$client.prepare(SQL_CARTOES).bind(householdId),
    db.$client.prepare(sqlFaturas(escopo)).bind(...escopo.params),
    db.$client.prepare(sqlTotais(escopo)).bind(...escopo.params, ...escopo.params, ...escopo.params),
    db.$client.prepare(sqlParcelasDaBase(escopo)).bind(...escopo.params),
    db.$client.prepare(SQL_CALENDARIO).bind(householdId),
    db.$client.prepare(SQL_DIA_DO_LAR).bind(householdId),
    db.$client.prepare(sqlRecentes(escopo)).bind(householdId, ...escopo.params, householdId, hoje, hoje),
    db.$client.prepare(sqlParcelasMandadas(escopo)).bind(...escopo.params),
  ]);

  const cartoes = linhas<LinhaDeCartao>(resultados[0]);
  const faturas = faturasDe(linhas<LinhaDeFatura>(resultados[1]));
  const totais = totaisDe(linhas<LinhaDeTotal>(resultados[2]));
  const parcelas = parcelasDe(linhas<LinhaDeParcela>(resultados[3]));
  const mandadas = mandadasDe(linhas<LinhaDeMandada>(resultados[7]));
  const cicloDe = cicloDaData(
    calendarioDe(linhas<LinhaDeCiclo>(resultados[4])),
    linhas<{ cycle_start_day: number }>(resultados[5])[0]?.cycle_start_day ?? DIA_PADRAO_DO_LAR,
  );
  const rotulos = rotulosDosCartoes(cartoes);

  let abertasCents = 0;
  let futurasCents = 0;
  const cards = cartoes.map((cartao) => {
    const serie = montarSerie(
      faturas.filter((fatura) => fatura.cardId === cartao.id),
      totais,
      parcelas.filter((parcela) => parcela.cardId === cartao.id),
      cicloDe,
      mandadas.filter((parcela) => parcela.cardId === cartao.id),
    );
    const atual = faturaAtual(serie);
    abertasCents += serie.aberta?.totalCents ?? 0;
    futurasCents += serie.futurasCents;
    return {
      id: cartao.id,
      label: rotulos.get(cartao.id) ?? cartao.institution_name,
      bankName: cartao.institution_name,
      last4: cartao.last4,
      color: cartao.institution_color ?? "#0E9A63",
      limitCents: cartao.limit_cents,
      availableCents: cartao.available_cents,
      badge: selo(serie),
      current: atual,
      openTotalCents: atual?.state === "fechada" ? totalDaNovaAberta(serie) : null,
    };
  });

  const recent = linhas<LinhaDeLancamento>(resultados[6]).map((linha) =>
    paraCompra(
      lancamentoDe(linha),
      rotulos.get(linha.card_id ?? "") ??
        rotuloDoCartao(linha.institution_name ?? "", linha.last4 ?? "", false),
    ),
  );

  return { openBillsCents: abertasCents, futureInstallmentsCents: futurasCents, cards, recent };
}

// GET /api/cards/:cardId: o cartão, a série de faturas, a média e as compras da fatura aberta. null quando o cartão
// não é do lar (a rota responde 404).
export async function lerCartao(
  db: Db,
  householdId: string,
  cardId: string,
): Promise<RespostaDeCartao | null> {
  const escopo = escopoDeCartoes(householdId, cardId);
  const resultados = await db.$client.batch([
    db.$client.prepare(SQL_CARTOES).bind(householdId),
    db.$client.prepare(sqlFaturas(escopo)).bind(...escopo.params),
    db.$client.prepare(sqlTotais(escopo)).bind(...escopo.params, ...escopo.params, ...escopo.params),
    db.$client.prepare(sqlParcelasDaBase(escopo)).bind(...escopo.params),
    db.$client.prepare(SQL_CALENDARIO).bind(householdId),
    db.$client.prepare(SQL_DIA_DO_LAR).bind(householdId),
    db.$client.prepare(sqlAbertas(escopo)).bind(householdId, ...escopo.params, cardId),
    db.$client.prepare(sqlParcelasMandadas(escopo)).bind(...escopo.params),
  ]);

  const cartoes = linhas<LinhaDeCartao>(resultados[0]);
  const cartao = cartoes.find((linha) => linha.id === cardId);
  if (!cartao) return null;

  const serie = montarSerie(
    faturasDe(linhas<LinhaDeFatura>(resultados[1])),
    totaisDe(linhas<LinhaDeTotal>(resultados[2])),
    parcelasDe(linhas<LinhaDeParcela>(resultados[3])),
    cicloDaData(
      calendarioDe(linhas<LinhaDeCiclo>(resultados[4])),
      linhas<{ cycle_start_day: number }>(resultados[5])[0]?.cycle_start_day ?? DIA_PADRAO_DO_LAR,
    ),
    mandadasDe(linhas<LinhaDeMandada>(resultados[7])),
  );
  const media = mediaDasSeis(serie);
  const itens = linhas<LinhaDeLancamento>(resultados[6]).map(lancamentoDe);
  const aberta = serie.aberta;

  return {
    card: {
      id: cartao.id,
      label: rotulosDosCartoes(cartoes).get(cardId) ?? cartao.institution_name,
      bankName: cartao.institution_name,
      last4: cartao.last4,
      color: cartao.institution_color ?? "#0E9A63",
      limitCents: cartao.limit_cents,
      availableCents: cartao.available_cents,
      bestDayOn: melhorDia(cartao.best_day, aberta),
    },
    badge: selo(serie),
    open: aberta
      ? {
          billId: aberta.billId ?? "",
          cycleKey: aberta.cycleKey,
          closesOn: aberta.closesOn,
          dueOn: aberta.dueOn,
          totalCents: aberta.totalCents,
        }
      : null,
    futureInstallmentsCents: serie.futurasCents,
    avg6Cents: media.avgCents,
    avgMonths: media.meses,
    bills: serie.faturas.map((fatura) => ({
      billId: fatura.billId,
      cycleKey: fatura.cycleKey,
      closesOn: fatura.closesOn,
      dueOn: fatura.dueOn,
      status: fatura.status,
      paidOn: fatura.paidOn,
      totalCents: fatura.totalCents,
      spentCents: fatura.spentCents,
      advancedCents: fatura.advancedCents,
      futureItems: fatura.futureItems,
    })),
    openItems: itens.map((lancamento) => paraCompra(lancamento)),
    openCount: itens.filter((lancamento) => !lancamento.hidden).length,
    openHiddenCount: itens.filter((lancamento) => lancamento.hidden).length,
  };
}
