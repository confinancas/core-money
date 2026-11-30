import { dueDateForCycle } from "../../shared/fixed-bills/due-date";
import { projectedCents } from "../../shared/fixed-bills/from-transaction";
import { setTransactionCategoryStmt } from "../categorization/apply";
import type { Db } from "../db/client";
import {
  chaveDoEscopo,
  type EntradaDeOcorrenciaPaga,
  listaDeMovimentos,
  upsertPaidOccurrencesStmt,
} from "./service";

// Reconhece os próximos pagamentos de uma conta fixa (TASK-0406): saída nova, visível, com valor negativo, sem conta,
// cuja chave (escopo e valor) é a de uma conta ativa. O valor não conta: as contas variam. Uma leitura e uma escrita.
// A lista de ids entra por json_each como laço de fora (CROSS JOIN); o EXISTS sem correlação, avaliado uma vez, faz
// o lar sem conta fixa não ler transação nenhuma.

const ESCOPOS = ["estabelecimento", "destinatario"] as const;

const leituraDoEscopo = (
  escopo: (typeof ESCOPOS)[number],
): string => `SELECT t.id AS id, t.cycle_key AS cycle_key,
    t.local_date AS local_date, t.categorized_by AS categorized_by, b.id AS bill_id, b.amount_cents AS bill_amount,
    b.due_day AS due_day, b.category_id AS bill_category, b.spend_type AS bill_spend, c.id AS category_ativa,
    k.starts_on AS starts_on, k.ends_on AS ends_on,
    COALESCE((SELECT -SUM(p.amount_cents) FROM transactions AS p WHERE p.household_id = t.household_id
      AND p.fixed_bill_id = b.id AND p.hidden = 0 AND p.removed_at IS NULL AND p.cycle_key =
        (SELECT pc.key FROM cycles AS pc WHERE pc.household_id = t.household_id AND pc.ends_on < k.starts_on
          ORDER BY pc.starts_on DESC LIMIT 1)), 0) AS linked,
    COALESCE((SELECT o.expected_cents FROM fixed_bill_occurrences AS o WHERE o.fixed_bill_id = b.id
      AND o.status = 'paga' AND o.paid_transaction_id IS NULL AND o.cycle_key =
        (SELECT pc.key FROM cycles AS pc WHERE pc.household_id = t.household_id AND pc.ends_on < k.starts_on
          ORDER BY pc.starts_on DESC LIMIT 1)), 0) AS manual
  FROM json_each(?) AS j
  CROSS JOIN transactions AS t ON t.id = j.value AND t.household_id = ? AND t.hidden = 0 AND t.removed_at IS NULL
    AND t.amount_cents < 0 AND t.fixed_bill_id IS NULL AND t.movement IN ${listaDeMovimentos(escopo)}
  JOIN fixed_bills AS b ON b.household_id = t.household_id AND b.archived_at IS NULL
    AND b.match_scope = '${escopo}' AND b.match_value = ${chaveDoEscopo(escopo)}
    AND ((t.movement = 'compra') = (b.payment_method = 'cartao'))
  LEFT JOIN categories AS c ON c.id = b.category_id AND c.household_id = t.household_id AND c.archived_at IS NULL
  LEFT JOIN cycles AS k ON k.household_id = t.household_id AND k.key = t.cycle_key
  WHERE EXISTS (SELECT 1 FROM fixed_bills AS x WHERE x.household_id = ? AND x.archived_at IS NULL AND x.match_value IS NOT NULL)`;

const SQL_CASAMENTOS = ESCOPOS.map(leituraDoEscopo).join(" UNION ALL ");

type Casamento = {
  id: string;
  cycle_key: string | null;
  local_date: string;
  categorized_by: string | null;
  bill_id: string;
  bill_amount: number;
  due_day: number | null;
  bill_category: string | null;
  bill_spend: string | null;
  category_ativa: string | null;
  starts_on: string | null;
  ends_on: string | null;
  linked: number;
  manual: number;
};

// Só o que não foi categorizado por uma pessoa ganha a categoria e o tipo da conta.
const aceitaDaConta = (casamento: Casamento): boolean =>
  casamento.categorized_by === null || casamento.categorized_by === "regra";

const dosIds = (
  db: Db,
  sql: string,
  ids: readonly string[],
  householdId: string,
  antes: unknown[],
  extra: { sql: string; params: unknown[] } = { sql: "", params: [] },
) =>
  db.$client
    .prepare(
      `${sql} WHERE id IN (SELECT t.id FROM json_each(?) AS j CROSS JOIN transactions AS t ON t.id = j.value AND t.household_id = ?)${extra.sql}`,
    )
    .bind(...antes, JSON.stringify(ids), householdId, ...extra.params);

export async function linkKnownPayments(
  db: Db,
  householdId: string,
  transactionIds: readonly string[],
  now: string,
): Promise<void> {
  const ids = [...new Set(transactionIds)];
  if (ids.length === 0) return;
  const json = JSON.stringify(ids);
  const lidas = await db.$client
    .prepare(SQL_CASAMENTOS)
    .bind(json, householdId, householdId, json, householdId, householdId)
    .all();
  const casamentos = lidas.results as Casamento[];
  if (casamentos.length === 0) return;

  const porConta = new Map<string, Casamento[]>();
  for (const casamento of casamentos) {
    porConta.set(casamento.bill_id, [...(porConta.get(casamento.bill_id) ?? []), casamento]);
  }

  const escritas: D1PreparedStatement[] = [];
  const categorizadas: string[] = [];
  const pagas = new Map<string, EntradaDeOcorrenciaPaga>();
  for (const [billId, linhas] of porConta) {
    escritas.push(
      dosIds(
        db,
        "UPDATE transactions SET fixed_bill_id = ?",
        linhas.map((l) => l.id),
        householdId,
        [billId],
        // Só vale se a transação continua sem conta e a conta continua ativa (outra pessoa pode ter mexido desde a leitura).
        {
          sql: " AND fixed_bill_id IS NULL AND EXISTS (SELECT 1 FROM fixed_bills WHERE id = ? AND household_id = ? AND archived_at IS NULL)",
          params: [billId, householdId],
        },
      ),
    );
    const aceitam = linhas.filter(aceitaDaConta);
    for (const linha of aceitam) {
      if (linha.category_ativa !== null && linha.bill_category !== null) {
        escritas.push(
          setTransactionCategoryStmt(db, {
            householdId,
            transactionId: linha.id,
            categoryId: linha.bill_category,
            by: "regra",
            ruleId: null,
            now,
            onlyIfFixedBillId: billId,
          }),
        );
        categorizadas.push(linha.id);
      }
    }
    const comTipo = aceitam.filter((linha) => linha.bill_spend !== null);
    const tipo = comTipo[0]?.bill_spend;
    if (tipo !== undefined && tipo !== null) {
      // Compra de cartão nunca é Metas nem Investimentos (o manual): ali a linha fica com o tipo que já tem.
      escritas.push(
        dosIds(
          db,
          "UPDATE transactions SET spend_type = ?, spend_type_source = 'regra'",
          comTipo.map((l) => l.id),
          householdId,
          [tipo],
          {
            sql: " AND fixed_bill_id = ? AND NOT (card_id IS NOT NULL AND ? IN ('metas', 'investimentos'))",
            params: [billId, tipo],
          },
        ),
      );
    }
    // Uma ocorrência paga por ciclo, com a transação mais recente do lote naquele ciclo.
    for (const linha of linhas) {
      if (linha.cycle_key === null || linha.starts_on === null || linha.ends_on === null) continue;
      const chave = `${billId}|${linha.cycle_key}`;
      const atual = pagas.get(chave);
      if (atual !== undefined && `${atual.o}|${atual.t}` >= `${linha.local_date}|${linha.id}`) continue;
      pagas.set(chave, {
        b: billId,
        k: linha.cycle_key,
        d:
          linha.due_day === null
            ? null
            : dueDateForCycle(linha.due_day, { startsOn: linha.starts_on, endsOn: linha.ends_on }),
        e: projectedCents(linha.bill_amount, {
          linkedCents: linha.linked,
          paidWithoutTransactionCents: linha.manual,
        }),
        t: linha.id,
        o: linha.local_date,
      });
    }
  }
  if (pagas.size > 0) escritas.push(upsertPaidOccurrencesStmt(db, [...pagas.values()]));
  // O último valor pago de cada conta: o da transação ligada mais recente (não o do lote: o lote pode ser histórico).
  for (const billId of porConta.keys()) {
    escritas.push(
      db.$client
        .prepare(
          `UPDATE fixed_bills SET amount_cents = COALESCE((SELECT -t.amount_cents FROM transactions AS t
               WHERE t.household_id = ? AND t.fixed_bill_id = ? AND t.hidden = 0 AND t.removed_at IS NULL AND t.amount_cents < 0
               ORDER BY t.local_date DESC, t.id DESC LIMIT 1), amount_cents) WHERE id = ? AND household_id = ? AND archived_at IS NULL`,
        )
        .bind(householdId, billId, billId, householdId),
    );
  }
  // Saiu da fila de sugestão da IA o que já tem categoria.
  if (categorizadas.length > 0) {
    escritas.push(
      db.$client
        .prepare(
          `DELETE FROM categorization_queue WHERE transaction_id IN (SELECT t.id FROM json_each(?) AS j
             CROSS JOIN transactions AS t ON t.id = j.value AND t.household_id = ? AND t.category_id IS NOT NULL)`,
        )
        .bind(JSON.stringify(categorizadas), householdId),
    );
  }
  await db.$client.batch(escritas);
}
