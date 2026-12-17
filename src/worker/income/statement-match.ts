import { INCOME_CANDIDATE_MOVEMENTS } from "../../shared/categorization";
import { addDays } from "../../shared/cycle";
import { todayInSaoPaulo } from "../../shared/sao-paulo-date";
import { ensureCalendar } from "../cycle/calendar";
import type { Db } from "../db/client";
import { type Casamento, casamentosDoExtrato, casaRendaPeloExtrato } from "./casamento-puro";
import { addTransactionReceiptStmts, removeTransactionReceiptStmt } from "./receipts";

// Casamento de entradas com as rendas pelo texto do extrato (TASK-0902). Só rendas ativas em "automático" ou "em partes"
// com texto. Casa quando o texto da renda aparece no texto do extrato (sem acento e sem caixa). Mais de uma casando: vence
// o texto mais longo; empate, nenhuma (a entrada fica para classificar).

// Consultas do pipeline e do recasamento. A lista de ids entra por json_each, como laço de fora (CROSS JOIN).
export const SQL_RENDAS_DO_EXTRATO = `SELECT id, statement_text FROM fixed_incomes
  WHERE household_id = ? AND archived_at IS NULL AND arrival IN ('auto', 'partes') AND statement_text IS NOT NULL`;

// Passo do pipeline: as escritas de cada casamento (recebimento e marca), com o id novo do recebimento.
export function escritasDosCasamentos(
  db: Db,
  householdId: string,
  casamentos: readonly Casamento[],
  agora: string,
): D1PreparedStatement[] {
  return casamentos.flatMap((casamento) =>
    addTransactionReceiptStmts(db, householdId, {
      receiptId: crypto.randomUUID(),
      fixedIncomeId: casamento.fixedIncomeId,
      cycleKey: casamento.cycleKey,
      transactionId: casamento.transactionId,
      receivedOn: casamento.receivedOn,
      amountCents: casamento.amountCents,
      confirmedBy: "extrato",
      categorizedBy: "regra",
      agora,
    }),
  );
}

const SQL_CICLOS = "SELECT key, starts_on, ends_on FROM cycles WHERE household_id = ? ORDER BY starts_on";
const SQL_EXTRATO_DA_RENDA = `SELECT r.transaction_id AS transaction_id, r.cycle_key AS cycle_key,
    t.original_description AS description, t.local_date AS received_on, t.amount_cents AS amount_cents
  FROM fixed_income_receipts AS r
  JOIN transactions AS t ON t.id = r.transaction_id AND t.household_id = ?
  WHERE r.fixed_income_id = ? AND r.transaction_id IS NOT NULL AND r.confirmed_by = 'extrato'`;
// Só o que pode mudar de renda: sem renda, ainda, nos últimos 13 ciclos (o de hoje e os 12 que a média do limite olha,
// TASK-0219); um ciclo de transição pode passar de um mês, daí a folga em dias.
// Movimentos de entrada, como a lista compartilhada da classificação (INCOME_CANDIDATE_MOVEMENTS).
const MOVIMENTOS_SQL = INCOME_CANDIDATE_MOVEMENTS.map((movimento) => `'${movimento}'`).join(", ");

const SQL_NAO_CLASSIFICADAS = `SELECT id, original_description AS description, local_date AS received_on, cycle_key,
    amount_cents FROM transactions
  WHERE household_id = ? AND hidden = 0 AND removed_at IS NULL AND income_kind IS NULL AND amount_cents > 0
    AND movement IN (${MOVIMENTOS_SQL}) AND local_date >= date(?, '-430 days')`;

type LinhaDeCiclo = { key: string; starts_on: string; ends_on: string };
type LinhaDoRecebimento = {
  transaction_id: string;
  cycle_key: string;
  description: string;
  received_on: string;
  amount_cents: number;
};
type LinhaDeCandidata = {
  id: string;
  description: string;
  received_on: string;
  cycle_key: string | null;
  amount_cents: number;
};

// Recasamento de uma renda (salvar texto ou forma, ou excluir): o ciclo atual e os 12 anteriores. O extrato dessa renda
// que não casa mais volta à fila (de renda excluída ou que passou a manual, só o ciclo atual e o anterior: o resto é
// histórico), e as entradas sem renda desses ciclos são recasadas. Uma leitura e uma escrita.
export async function rematchFixedIncome(
  db: Db,
  householdId: string,
  fixedIncomeId: string,
  agora: Date,
): Promise<void> {
  const hoje = todayInSaoPaulo(agora);
  // O calendário do dia precisa existir para achar o ciclo atual; num lar que ainda não importou, cria os ciclos.
  await ensureCalendar(db, householdId, addDays(hoje, -120), hoje);
  const [ciclosLidos, rendasLidas, extratoLido, candidatasLidas] = await db.$client.batch([
    db.$client.prepare(SQL_CICLOS).bind(householdId),
    db.$client.prepare(SQL_RENDAS_DO_EXTRATO).bind(householdId),
    db.$client.prepare(SQL_EXTRATO_DA_RENDA).bind(householdId, fixedIncomeId),
    db.$client.prepare(SQL_NAO_CLASSIFICADAS).bind(householdId, hoje),
  ]);

  const ciclos = (ciclosLidos?.results ?? []) as LinhaDeCiclo[];
  const atual = ciclos.find((ciclo) => ciclo.starts_on <= hoje && hoje <= ciclo.ends_on);
  if (!atual) return;
  const posicao = ciclos.indexOf(atual);
  const ultimos = (quantos: number) =>
    new Set(ciclos.slice(Math.max(0, posicao + 1 - quantos), posicao + 1).map((ciclo) => ciclo.key));
  const chaves = ultimos(13);

  const rendas = ((rendasLidas?.results ?? []) as { id: string; statement_text: string }[]).map((renda) => ({
    id: renda.id,
    statementText: renda.statement_text,
  }));

  // Os recebimentos desta renda que podem voltar: se o texto ainda casa com ela, ficam; senão, voltam à fila.
  const chavesDaVolta = rendas.some((renda) => renda.id === fixedIncomeId) ? chaves : ultimos(2);
  const doExtrato = ((extratoLido?.results ?? []) as LinhaDoRecebimento[]).filter((linha) =>
    chavesDaVolta.has(linha.cycle_key),
  );
  const voltam = doExtrato.filter(
    (linha) => casaRendaPeloExtrato(linha.description, rendas) !== fixedIncomeId,
  );

  const escritas: D1PreparedStatement[] = [];
  for (const linha of voltam) {
    escritas.push(...removeTransactionReceiptStmt(db, householdId, fixedIncomeId, linha.transaction_id));
  }

  // Candidatas: as sem renda desses ciclos, mais as que acabaram de voltar à fila.
  const candidatas = [
    ...((candidatasLidas?.results ?? []) as LinhaDeCandidata[]).filter(
      (linha) => linha.cycle_key !== null && chaves.has(linha.cycle_key),
    ),
    ...voltam.map((linha) => ({
      id: linha.transaction_id,
      description: linha.description,
      received_on: linha.received_on,
      cycle_key: linha.cycle_key,
      amount_cents: linha.amount_cents,
    })),
  ];
  const casamentos = casamentosDoExtrato(
    candidatas.map((linha) => ({
      id: linha.id,
      description: linha.description,
      receivedOn: linha.received_on,
      cycleKey: linha.cycle_key,
      amountCents: linha.amount_cents,
    })),
    rendas,
  );
  escritas.push(...escritasDosCasamentos(db, householdId, casamentos, agora.toISOString()));

  if (escritas.length > 0) await db.$client.batch(escritas);
}
