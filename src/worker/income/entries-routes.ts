import { Hono } from "hono";
import { addDays, cycleForDate } from "../../shared/cycle";
import { todayInSaoPaulo } from "../../shared/sao-paulo-date";
import { ensureCalendar, loadCalendar } from "../cycle/calendar";
import type { AppEnv } from "../env";
import { getSession, requireHousehold, type SessionResolver } from "../household/context";
import { apiError } from "../http/errors";
import { loadIncomeEntries } from "./entries";
import { CICLO_VALIDO, DIAS_PARA_TRAS } from "./receipts-routes";

// GET /api/cycle/income/entries (TASK-0904): pendentes, variável e reembolsos do ciclo, no lar da sessão.
export function entriesRoutes(
  resolveSession: SessionResolver,
  agora: () => Date = () => new Date(),
): Hono<AppEnv> {
  const rotas = new Hono<AppEnv>();

  rotas.get("/cycle/income/entries", requireHousehold(resolveSession), async (c) => {
    const { householdId } = getSession(c);
    const db = c.var.db;
    const pedido = c.req.query("cycleKey");
    if (pedido !== undefined && !CICLO_VALIDO.test(pedido)) {
      return apiError(c, 422, "validacao", undefined, { fields: { cycleKey: "Escolha um ciclo válido." } });
    }
    const hoje = todayInSaoPaulo(agora());
    await ensureCalendar(db, householdId, addDays(hoje, -DIAS_PARA_TRAS), hoje);
    let chave = pedido;
    if (chave === undefined) {
      const atual = cycleForDate(hoje, await loadCalendar(db, householdId));
      if (!atual) return apiError(c, 404, "nao_encontrada");
      chave = atual.key;
    }
    const entradas = await loadIncomeEntries(db, householdId, chave);
    if (!entradas) return apiError(c, 404, "nao_encontrada");
    return c.json(entradas, 200);
  });

  return rotas;
}
