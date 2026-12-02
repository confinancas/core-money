import type { RespostaDasContas } from "../../shared/api/payables";
import type { Ciclo } from "../../shared/cycle";
import { COUNTS_SQL } from "../cycle/predicates";
import type { Db } from "../db/client";
import { pendingPayablesListSql, pendingPayablesParams } from "./pending";

// Contas do mês (TASK-0405). Os pendentes vêm da consulta única da TASK-0804 (a mesma do "Falta depositar"); as contas
// fixas no cartão só aparecem aqui (a compra já está na fatura), e os pagos saem de duas consultas do ciclo atual.

type Forma = "boleto" | "pix" | "debito" | "cartao";
type LinhaPendente = {
  kind: "fatura" | "conta";
  id: string;
  due_on: string | null;
  amount_cents: number;
  card_id: string | null;
  institution_name: string | null;
  last4: string | null;
  cards_in_bank: number | null;
  fixed_bill_id: string | null;
  name: string | null;
  payment_method: Forma | null;
};
type LinhaPaga = LinhaPendente & { paid_on: string; matched: number };

const SQL_CONTAS_NO_CARTAO = `SELECT 'conta' AS kind, o.id AS id, o.due_on AS due_on, o.expected_cents AS amount_cents,
    fb.id AS fixed_bill_id, fb.name AS name, fb.payment_method AS payment_method
  FROM fixed_bill_occurrences AS o JOIN fixed_bills AS fb ON fb.id = o.fixed_bill_id
  WHERE fb.household_id = ? AND o.status = 'pendente' AND o.cycle_key = ? AND fb.payment_method = 'cartao'
    AND fb.archived_at IS NULL
  ORDER BY o.due_on IS NULL, o.due_on, o.id`;

// Pagas: as do ciclo atual e as de ciclos anteriores pagas dentro da janela do ciclo atual (?2 a ?3).
const SQL_FATURAS_PAGAS = `SELECT 'fatura' AS kind, b.id AS id, b.paid_on AS paid_on, COALESCE(b.amount_cents, 0) AS amount_cents,
    c.id AS card_id, bi.institution_name AS institution_name, c.last4 AS last4,
    (SELECT COUNT(*) FROM cards AS c2 WHERE c2.bank_item_id = c.bank_item_id) AS cards_in_bank
  FROM bills AS b JOIN cards AS c ON c.id = b.card_id
  JOIN bank_items AS bi ON bi.id = c.bank_item_id JOIN pluggy_connections AS pc ON pc.id = bi.connection_id
  WHERE pc.household_id = ? AND bi.disconnected_at IS NULL AND b.status = 'paga' AND b.paid_on IS NOT NULL
    AND (b.cycle_key = ? OR (b.cycle_key < ? AND b.paid_on BETWEEN ? AND ?))`;

const SQL_CONTAS_PAGAS = `SELECT 'conta' AS kind, o.id AS id, o.paid_on AS paid_on, fb.id AS fixed_bill_id, fb.name AS name,
    fb.payment_method AS payment_method, o.paid_transaction_id IS NOT NULL AS matched,
    COALESCE((SELECT -SUM(t.amount_cents) FROM transactions AS t WHERE t.household_id = fb.household_id
      AND t.fixed_bill_id = fb.id AND t.cycle_key = o.cycle_key AND ${COUNTS_SQL}), o.expected_cents) AS amount_cents
  FROM fixed_bill_occurrences AS o JOIN fixed_bills AS fb ON fb.id = o.fixed_bill_id
  WHERE fb.household_id = ? AND fb.archived_at IS NULL AND o.status = 'paga' AND o.paid_on IS NOT NULL
    AND (o.cycle_key = ? OR (o.cycle_key < ? AND o.paid_on BETWEEN ? AND ?))`;

const rotuloDaFatura = (l: LinhaPendente): string =>
  `Fatura ${l.institution_name ?? "cartão"}${(l.cards_in_bank ?? 1) > 1 ? ` · final ${l.last4}` : ""}`;

export async function listCyclePayables(
  db: Db,
  householdId: string,
  cycle: Ciclo,
): Promise<RespostaDasContas> {
  const c = db.$client;
  const [pendentes, noCartao, faturasPagas, contasPagas] = await c.batch([
    c.prepare(pendingPayablesListSql).bind(...pendingPayablesParams(householdId, cycle.key)),
    c.prepare(SQL_CONTAS_NO_CARTAO).bind(householdId, cycle.key),
    c.prepare(SQL_FATURAS_PAGAS).bind(householdId, cycle.key, cycle.key, cycle.startsOn, cycle.endsOn),
    c.prepare(SQL_CONTAS_PAGAS).bind(householdId, cycle.key, cycle.key, cycle.startsOn, cycle.endsOn),
  ]);
  const linhas = [...(pendentes?.results ?? []), ...(noCartao?.results ?? [])] as LinhaPendente[];
  const pending: RespostaDasContas["pending"] = linhas.map((l) =>
    l.kind === "fatura"
      ? {
          kind: "fatura",
          id: l.id,
          cardId: l.card_id as string,
          label: rotuloDaFatura(l),
          dueOn: l.due_on,
          amountCents: l.amount_cents,
        }
      : {
          kind: "conta",
          id: l.id,
          fixedBillId: l.fixed_bill_id as string,
          label: l.name as string,
          dueOn: l.due_on,
          paymentMethod: l.payment_method as Forma,
          amountCents: l.amount_cents,
          estimated: true,
        },
  );
  const pagas = [...(faturasPagas?.results ?? []), ...(contasPagas?.results ?? [])] as LinhaPaga[];
  pagas.sort((a, b) => (a.paid_on < b.paid_on ? 1 : a.paid_on > b.paid_on ? -1 : a.id < b.id ? -1 : 1));
  const paid: RespostaDasContas["paid"] = pagas.map((l) =>
    l.kind === "fatura"
      ? {
          kind: "fatura",
          id: l.id,
          cardId: l.card_id as string,
          label: rotuloDaFatura(l),
          paidOn: l.paid_on,
          amountCents: l.amount_cents,
        }
      : {
          kind: "conta",
          id: l.id,
          fixedBillId: l.fixed_bill_id as string,
          label: l.name as string,
          paidOn: l.paid_on,
          paymentMethod: l.payment_method as Forma,
          matched: l.matched === 1,
          amountCents: l.amount_cents,
        },
  );
  return {
    cycle: { key: cycle.key, startsOn: cycle.startsOn, endsOn: cycle.endsOn },
    pending,
    paid,
    counts: { pending: pending.length, paid: paid.length, total: pending.length + paid.length },
  };
}
