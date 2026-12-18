import type { RespostaDoInicio } from "../../shared/api/home";
import { projectFutureBills, ultimasDeCadaSerie } from "../../shared/cards/installments";
import { type Ciclo, cycleAfter, cycleForDate } from "../../shared/cycle";
import { displayName } from "../../shared/transactions/display-name";
import { contasComSaldo, SQL_CONTAS_COM_SALDO } from "../accounts/saldos";
import { cicloDaData, rotuloDoCartao } from "../cards/montagem";
import { escopoDeCartoes, sqlParcelasDaBase } from "../cards/queries";
import { calendarioDaLeitura, ensureCalendar, leituraCalendarioStmts } from "../cycle/calendar";
import { SPENT_IN_LIMIT_SQL } from "../cycle/predicates";
import type { Db } from "../db/client";
import { SQL_BANCOS_DO_LAR } from "../sync/routes";
import { situacaoDoBanco } from "../sync/situacao";

// GET /api/home (TASK-0401): tudo o que o Início mostra além do resumo do ciclo e da fila. Um único db.batch(); as somas
// vêm do SQL, com o mesmo predicado do anel (SPENT_IN_LIMIT_SQL), e o TypeScript só junta linhas já agrupadas.

export type ContextoDoCiclo = { cycle: Ciclo; next: Ciclo; cicloDe: (data: string) => string };

async function lerCalendario(db: Db, householdId: string) {
  const [calendario, lar] = await db.$client.batch(leituraCalendarioStmts(db, householdId));
  return calendarioDaLeitura(calendario, lar);
}

// O ciclo de hoje, o seguinte e a função que diz o ciclo de uma data. Cria o calendário se hoje ainda não tem ciclo.
export async function contextoDoCiclo(db: Db, householdId: string, hoje: string): Promise<ContextoDoCiclo> {
  let lido = await lerCalendario(db, householdId);
  if (cycleForDate(hoje, lido.ciclos) === null) {
    await ensureCalendar(db, householdId, hoje, hoje);
    lido = await lerCalendario(db, householdId);
  }
  const cycle = cycleForDate(hoje, lido.ciclos);
  if (cycle === null || lido.diaDoLar === null) throw new Error("sem ciclo para hoje");
  const next = lido.ciclos.find((c) => c.startsOn > cycle.endsOn) ?? cycleAfter(cycle.endsOn, lido.diaDoLar);
  return { cycle, next, cicloDe: cicloDaData(lido.ciclos, lido.diaDoLar) };
}

const SQL_LAR = `SELECT h.pct_fixed, h.pct_comfort, h.pct_education, h.pct_extras, h.pct_pleasures,
    EXISTS (SELECT 1 FROM bank_items AS bi JOIN pluggy_connections AS pc ON pc.id = bi.connection_id
      WHERE pc.household_id = h.id AND bi.disconnected_at IS NULL) AS has_banks
  FROM households AS h WHERE h.id = ?`;

// Fechamentos do ciclo: faturas de cartões de bancos não desconectados, em ordem de data.
const sqlFechamentos = (escopo: { sql: string }) => `SELECT b.card_id AS card_id, b.closes_on AS closes_on,
    bi.institution_name AS institution_name, c.last4 AS last4
  FROM bills AS b JOIN cards AS c ON c.id = b.card_id JOIN bank_items AS bi ON bi.id = c.bank_item_id
  WHERE b.card_id IN ${escopo.sql} AND b.closes_on >= ? AND b.closes_on <= ?
  ORDER BY b.closes_on, bi.institution_name, c.last4`;

// Gasto do ciclo por categoria (mãe e filha), com o predicado do anel: assim a soma bate com o anel.
const SQL_CATEGORIAS = `SELECT COALESCE(cat.parent_id, cat.id) AS parent_id, cat.id AS category_id, p.name AS parent_name,
    cat.name AS category_name, -SUM(t.amount_cents) AS spent
  FROM transactions AS t
  LEFT JOIN categories AS cat ON cat.id = t.category_id AND cat.household_id = t.household_id
  LEFT JOIN categories AS p ON p.id = COALESCE(cat.parent_id, cat.id) AND p.household_id = t.household_id
  WHERE t.household_id = ? AND t.cycle_key = ? AND ${SPENT_IN_LIMIT_SQL}
  GROUP BY COALESCE(cat.parent_id, cat.id), cat.id`;

const SQL_INSIGHT = `SELECT text, local_date, alert FROM insights
  WHERE household_id = ? AND kind = 'dia' AND local_date = ? AND status IN ('pronto', 'modelo') AND text IS NOT NULL
  ORDER BY created_at DESC, id DESC LIMIT 1`;

const SQL_GASTO_DO_PROXIMO = `SELECT COALESCE(-SUM(t.amount_cents), 0) AS spent FROM transactions AS t
  WHERE t.household_id = ? AND t.cycle_key = ? AND ${SPENT_IN_LIMIT_SQL}`;

// Parcelas que o banco já mandou como transação nas faturas do próximo ciclo: elas já estão no gasto desse ciclo.
// A oculta também conta como mandada: não soma no gasto e não volta pela projeção.
const sqlParcelasJaMandadas = (escopo: { sql: string }) => `SELECT t.card_id AS card_id,
    t.original_description AS original_description, t.custom_name AS custom_name, t.movement AS movement,
    t.counterparty_name AS counterparty_name, t.amount_cents AS amount_cents,
    t.installment_number AS installment_number, t.installment_total AS installment_total,
    t.establishment_key AS establishment_key
  FROM transactions AS t
  WHERE t.household_id = ? AND t.cycle_key = ? AND t.card_id IN ${escopo.sql} AND t.removed_at IS NULL
    AND t.movement = 'compra' AND t.installment_total > 1`;

type LinhaDeParcela = {
  card_id: string;
  original_description: string;
  custom_name: string | null;
  movement: string;
  counterparty_name: string | null;
  amount_cents: number;
  installment_number: number;
  installment_total: number;
  establishment_key: string | null;
  hidden?: number;
  closes_on?: string;
};

const linhas = <T>(r: D1Result<unknown> | undefined): T[] => (r?.results ?? []) as T[];

const nomeDe = (l: LinhaDeParcela): string =>
  displayName({
    customName: l.custom_name,
    movement: l.movement,
    counterpartyName: l.counterparty_name,
    originalDescription: l.original_description,
  });

// A chave não leva nome nem valor: o nome traz a marca da parcela ("LOJA 02/10"), e o banco põe o resto da divisão
// numa parcela. O establishment_key já sai sem a marca.
const chaveDaParcela = (l: LinhaDeParcela, numero: number): string =>
  `${l.card_id}|${numero}|${l.installment_total}|${l.establishment_key ?? nomeDe(l)}`;

// As parcelas que a fatura-base projeta para o próximo ciclo, sem repetir a que o banco já mandou como transação.
function parcelasProjetadas(
  bases: readonly LinhaDeParcela[],
  mandadas: readonly LinhaDeParcela[],
  proximo: string,
  cicloDe: (data: string) => string,
): number {
  const jaMandadas = new Set(mandadas.map((l) => chaveDaParcela(l, l.installment_number)));
  let soma = 0;
  // A consulta traz as faturas da última real até a aberta: cada compra projeta da última fatura onde apareceu.
  const ultimas = ultimasDeCadaSerie(
    bases.map((l) => ({
      l,
      closesOn: l.closes_on as string,
      installmentNumber: l.installment_number,
      installmentTotal: l.installment_total,
      key: `${l.card_id}|${l.establishment_key ?? nomeDe(l)}`,
    })),
  );
  for (const { l: linha } of ultimas) {
    const nome = nomeDe(linha);
    const projetadas = projectFutureBills(
      { closesOn: linha.closes_on as string, dueOn: null },
      [
        {
          name: nome,
          installmentNumber: linha.installment_number,
          installmentTotal: linha.installment_total,
          amountCents: linha.amount_cents,
          hidden: linha.hidden === 1,
        },
      ],
      cicloDe,
    );
    for (const fatura of projetadas) {
      if (fatura.cycleKey !== proximo) continue;
      for (const item of fatura.items) {
        const chave = chaveDaParcela(linha, item.installment);
        if (!jaMandadas.has(chave)) soma += Math.abs(linha.amount_cents);
      }
    }
  }
  return soma;
}

export async function loadHome(
  db: Db,
  householdId: string,
  today: string,
  ctx: ContextoDoCiclo,
): Promise<RespostaDoInicio> {
  const { cycle, next, cicloDe } = ctx;
  const c = db.$client;
  const escopo = escopoDeCartoes(householdId);
  const [lar, bancos, fechamentos, categorias, insight, gastoDoProximo, bases, mandadas, contas] =
    await c.batch([
      c.prepare(SQL_LAR).bind(householdId),
      c.prepare(SQL_BANCOS_DO_LAR).bind(householdId),
      c.prepare(sqlFechamentos(escopo)).bind(...escopo.params, cycle.startsOn, cycle.endsOn),
      c.prepare(SQL_CATEGORIAS).bind(householdId, cycle.key),
      c.prepare(SQL_INSIGHT).bind(householdId, today),
      c.prepare(SQL_GASTO_DO_PROXIMO).bind(householdId, next.key),
      c.prepare(sqlParcelasDaBase(escopo)).bind(...escopo.params),
      c.prepare(sqlParcelasJaMandadas(escopo)).bind(householdId, next.key, ...escopo.params),
      c.prepare(SQL_CONTAS_COM_SALDO).bind(householdId),
    ]);

  const l = linhas<Record<string, number>>(lar)[0] ?? {};

  const doBanco = linhas<{
    bank_item_id: string;
    institution_name: string;
    last_sync_at: string | null;
    aberta: number;
    ultimo_status: string | null;
    ultimo_erro: string | null;
  }>(bancos);
  const comSucesso = doBanco
    .filter((b): b is typeof b & { last_sync_at: string } => b.last_sync_at !== null)
    .sort((a, b) => b.last_sync_at.localeCompare(a.last_sync_at));
  const failedBanks = doBanco
    .filter(
      (b) =>
        situacaoDoBanco({ ultimoStatus: b.ultimo_status, ultimoErro: b.ultimo_erro, aberta: b.aberta === 1 })
          .failed,
    )
    .map((b) => ({ id: b.bank_item_id, name: b.institution_name }));

  const doFechamento = linhas<{
    card_id: string;
    closes_on: string;
    institution_name: string;
    last4: string;
  }>(fechamentos);
  const cartoesPorBanco = new Map<string, Set<string>>();
  for (const f of doFechamento) {
    const conjunto = cartoesPorBanco.get(f.institution_name) ?? new Set<string>();
    conjunto.add(f.card_id);
    cartoesPorBanco.set(f.institution_name, conjunto);
  }

  const mae = new Map<
    string | null,
    { name: string; amountCents: number; children: { id: string; name: string; amountCents: number }[] }
  >();
  for (const r of linhas<{
    parent_id: string | null;
    category_id: string | null;
    parent_name: string | null;
    category_name: string | null;
    spent: number;
  }>(categorias)) {
    const grupo = mae.get(r.parent_id) ?? {
      name: r.parent_name ?? "Sem categoria",
      amountCents: 0,
      children: [],
    };
    grupo.amountCents += r.spent;
    if (r.category_id !== null && r.category_id !== r.parent_id) {
      grupo.children.push({ id: r.category_id, name: r.category_name ?? "", amountCents: r.spent });
    }
    mae.set(r.parent_id, grupo);
  }
  const categories = [...mae.entries()]
    .filter(([, g]) => g.amountCents > 0)
    .sort((a, b) => b[1].amountCents - a[1].amountCents)
    .slice(0, 4)
    .map(([id, g]) => ({
      id,
      name: g.name,
      amountCents: g.amountCents,
      children: g.children.filter((f) => f.amountCents > 0).sort((a, b) => b.amountCents - a.amountCents),
    }));

  const dia = linhas<{ text: string; local_date: string; alert: number }>(insight)[0];

  return {
    hasBanks: l.has_banks === 1,
    limitSplit: {
      fixos: l.pct_fixed ?? 0,
      conforto: l.pct_comfort ?? 0,
      educacao: l.pct_education ?? 0,
      extras: l.pct_extras ?? 0,
      prazeres: l.pct_pleasures ?? 0,
    },
    closings: doFechamento.map((f) => ({
      cardId: f.card_id,
      label: rotuloDoCartao(
        f.institution_name,
        f.last4,
        (cartoesPorBanco.get(f.institution_name)?.size ?? 0) > 1,
      ),
      closesOn: f.closes_on,
    })),
    categories,
    insight: dia ? { text: dia.text, localDate: dia.local_date, alert: dia.alert === 1 } : null,
    lastSync: comSucesso[0]
      ? { at: comSucesso[0].last_sync_at, banks: comSucesso.map((b) => b.institution_name) }
      : null,
    failedBanks,
    nextCycle: {
      key: next.key,
      startsOn: next.startsOn,
      endsOn: next.endsOn,
      committedCents:
        (linhas<{ spent: number }>(gastoDoProximo)[0]?.spent ?? 0) +
        parcelasProjetadas(
          linhas<LinhaDeParcela>(bases),
          linhas<LinhaDeParcela>(mandadas),
          next.key,
          cicloDe,
        ),
    },
    accounts: contasComSaldo(contas),
  };
}
