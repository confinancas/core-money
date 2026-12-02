import type { Context } from "hono";
import { Hono } from "hono";
import { CorpoDePagaSchema } from "../../shared/api/payables";
import { todayInSaoPaulo } from "../../shared/sao-paulo-date";
import type { AppEnv } from "../env";
import {
  currentCycle,
  ensureOccurrences,
  setOccurrencePaid,
  setOccurrencePending,
  setOccurrenceSkipped,
} from "../fixed-bills/service";
import { getSession, requireHousehold, type SessionResolver } from "../household/context";
import { apiError } from "../http/errors";
import { listCyclePayables } from "../payables/list";

// Contas do mês (TASK-0405). Sessão obrigatória; tudo do lar da sessão: ocorrência de outro lar responde 404.

const naoEncontrada = (c: Context<AppEnv>) => apiError(c, 404, "not_found", "Conta não encontrada.");
const conferida = (c: Context<AppEnv>) =>
  apiError(c, 409, "conferida_no_extrato", "Esta conta foi conferida no extrato.");

type LinhaDaOcorrencia = {
  fixed_bill_id: string;
  name: string;
  payment_method: string;
  expected_cents: number;
  linked: number;
};

const dataValida = (texto: string): boolean => {
  const d = new Date(`${texto}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === texto;
};

// Montadas em /api/cycle e em /api/fixed-bill-occurrences (nunca em "/", para o requireHousehold não pegar rota pública).
export function contasDoMesRoutes(
  resolveSession: SessionResolver,
  agora: () => Date = () => new Date(),
): Hono<AppEnv> {
  const rotas = new Hono<AppEnv>();
  rotas.use(requireHousehold(resolveSession));

  rotas.get("/payables", async (c) => {
    const { householdId } = getSession(c);
    const ciclo = await currentCycle(c.var.db, householdId, agora());
    await ensureOccurrences(c.var.db, householdId, ciclo);
    return c.json(await listCyclePayables(c.var.db, householdId, ciclo));
  });

  // Balanço do ciclo atual: grava (idempotente) ou apaga `cycles.balance_closed_at`.
  const balanco = (fechar: boolean) => async (c: Context<AppEnv>) => {
    const { householdId } = getSession(c);
    const ciclo = await currentCycle(c.var.db, householdId, agora());
    const d1 = c.var.db.$client;
    const [, lida] = await d1.batch([
      d1
        .prepare(
          `UPDATE cycles SET balance_closed_at = ${fechar ? "COALESCE(balance_closed_at, ?)" : "?"}
           WHERE household_id = ? AND key = ? AND target_computed_on IS NOT NULL`,
        )
        .bind(fechar ? agora().toISOString() : null, householdId, ciclo.key),
      d1
        .prepare(
          "SELECT balance_closed_at, target_computed_on FROM cycles WHERE household_id = ? AND key = ?",
        )
        .bind(householdId, ciclo.key),
    ]);
    const linha = (lida?.results ?? [])[0] as
      | { balance_closed_at: string | null; target_computed_on: string | null }
      | undefined;
    if (linha === undefined || linha.target_computed_on === null)
      return apiError(c, 409, "ciclo_sem_fotografia", "O ciclo ainda não começou a ser calculado.");
    return c.json({ balanceClosedAt: linha.balance_closed_at });
  };
  rotas.post("/balance", balanco(true));
  rotas.delete("/balance", balanco(false));

  return rotas;
}

export function ocorrenciasDeContaRoutes(
  resolveSession: SessionResolver,
  agora: () => Date = () => new Date(),
): Hono<AppEnv> {
  const rotas = new Hono<AppEnv>();
  rotas.use(requireHousehold(resolveSession));

  async function ocorrencia(c: Context<AppEnv>): Promise<LinhaDaOcorrencia | null> {
    const { householdId } = getSession(c);
    return c.var.db.$client
      .prepare(
        `SELECT fb.id AS fixed_bill_id, fb.name AS name, fb.payment_method AS payment_method,
           o.expected_cents AS expected_cents, o.paid_transaction_id IS NOT NULL AS linked
         FROM fixed_bill_occurrences AS o JOIN fixed_bills AS fb ON fb.id = o.fixed_bill_id
         WHERE o.id = ? AND fb.household_id = ? AND fb.archived_at IS NULL`,
      )
      .bind(c.req.param("id"), householdId)
      .first<LinhaDaOcorrencia>();
  }

  rotas.post("/:id/paid", async (c) => {
    const { householdId } = getSession(c);
    const corpo = CorpoDePagaSchema.safeParse(await c.req.json().catch(() => ({})));
    if (!corpo.success || (corpo.data.paidOn !== undefined && !dataValida(corpo.data.paidOn)))
      return apiError(c, 400, "dados_invalidos", "Dados inválidos.");
    const linha = await ocorrencia(c);
    if (linha === null) return naoEncontrada(c);
    if (linha.payment_method === "cartao")
      return apiError(c, 422, "conta_no_cartao", "Esta conta fica paga quando a compra chega ao cartão.");
    if (linha.linked === 1) return conferida(c);
    const paidOn = corpo.data.paidOn ?? todayInSaoPaulo(agora());
    if (!(await setOccurrencePaid(c.var.db, householdId, c.req.param("id"), paidOn))) return naoEncontrada(c);
    return c.json({
      kind: "conta",
      id: c.req.param("id"),
      fixedBillId: linha.fixed_bill_id,
      label: linha.name,
      paidOn,
      paymentMethod: linha.payment_method,
      matched: false,
      amountCents: linha.expected_cents,
    });
  });

  const mudar =
    (acao: typeof setOccurrencePending, status: "pendente" | "dispensada") => async (c: Context<AppEnv>) => {
      const { householdId } = getSession(c);
      const linha = await ocorrencia(c);
      if (linha === null) return naoEncontrada(c);
      if (linha.linked === 1) return conferida(c);
      if (!(await acao(c.var.db, householdId, c.req.param("id") ?? ""))) return naoEncontrada(c);
      return c.json({ id: c.req.param("id"), status });
    };
  rotas.delete("/:id/paid", mudar(setOccurrencePending, "pendente"));
  rotas.post("/:id/skip", mudar(setOccurrenceSkipped, "dispensada"));

  return rotas;
}
