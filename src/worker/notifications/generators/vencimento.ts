// Vencimentos (TASK-0702). A chave da fatura é cartão + vencimento: a sintética trocada pela real mantém os dois.
// : faturas e contas fixas que vencem de hoje a hoje + 3 e ainda não foram pagas.
import { addDays, daysBetween } from "../../../shared/cycle";
import { formatMoney } from "../../../shared/money";
import { ddmm, type Generator, linhas, notificacao, quandoVence, SO_DE_MANHA } from "./types";

type Fatura = { id: string; card_id: string; due_on: string; amount_cents: number; card_name: string };
type Conta = { id: string; due_on: string; expected_cents: number; name: string };

const SQL_FATURAS = `SELECT b.id AS id, b.card_id AS card_id, b.due_on AS due_on, COALESCE(b.amount_cents, 0) AS amount_cents, c.name AS card_name
  FROM bills AS b
  JOIN cards AS c ON c.id = b.card_id
  JOIN bank_items AS bi ON bi.id = c.bank_item_id
  JOIN pluggy_connections AS pc ON pc.id = bi.connection_id
  WHERE pc.household_id = ? AND bi.disconnected_at IS NULL AND b.status <> 'paga' AND b.due_on BETWEEN ? AND ?`;

const SQL_CONTAS = `SELECT o.id AS id, o.due_on AS due_on, o.expected_cents AS expected_cents, fb.name AS name
  FROM fixed_bill_occurrences AS o JOIN fixed_bills AS fb ON fb.id = o.fixed_bill_id
  WHERE fb.household_id = ? AND fb.archived_at IS NULL AND fb.remind_3_days = 1 AND o.status = 'pendente'
    AND o.due_on BETWEEN ? AND ?`;

export const vencimento: Generator = {
  kind: "vencimento",
  slots: SO_DE_MANHA,
  queries: (db, ctx) => {
    const ate = addDays(ctx.today, 3);
    return [
      db.$client.prepare(SQL_FATURAS).bind(ctx.householdId, ctx.today, ate),
      db.$client.prepare(SQL_CONTAS).bind(ctx.householdId, ctx.today, ate),
    ];
  },
  build(ctx, [faturas, contas]) {
    const notificacoes = linhas<Fatura>(faturas).map((f) =>
      notificacao(ctx, "vencimento", {
        title: `Fatura ${f.card_name} vence ${quandoVence(daysBetween(ctx.today, f.due_on))}`,
        body: `${formatMoney(f.amount_cents)} · vence ${ddmm(f.due_on)} · ainda não foi paga`,
        dedupeKey: `vencimento:fatura:${f.card_id}:${f.due_on}`,
      }),
    );
    for (const c of linhas<Conta>(contas)) {
      notificacoes.push(
        notificacao(ctx, "vencimento", {
          title: `${c.name} vence ${quandoVence(daysBetween(ctx.today, c.due_on))}`,
          body:
            c.expected_cents > 0
              ? `${formatMoney(c.expected_cents)} · vence ${ddmm(c.due_on)} · ainda não foi paga`
              : `vence ${ddmm(c.due_on)} · ainda não foi paga`,
          dedupeKey: `vencimento:conta:${c.id}`,
        }),
      );
    }
    return notificacoes;
  },
};
