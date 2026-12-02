import { Hono } from "hono";
import type { AppEnv } from "../env";
import { getSession, requireHousehold, type SessionResolver } from "../household/context";
import { apiError } from "../http/errors";
import { buildCycleReport } from "../reports/cycle-report";

// GET /api/reports/latest e /api/reports/:cycleKey (TASK-1001): só ciclos fechados do lar da sessão.
export function relatoriosRoutes(
  resolveSession: SessionResolver,
  agora: () => Date = () => new Date(),
): Hono<AppEnv> {
  const rotas = new Hono<AppEnv>();
  rotas.use(requireHousehold(resolveSession));

  rotas.get("/:cycleKey", async (c) => {
    const { householdId } = getSession(c);
    const pedido = c.req.param("cycleKey");
    const indisponivel = () =>
      apiError(c, 404, "ciclo_indisponivel", "Relatório indisponível para este ciclo.");
    if (pedido !== "latest" && !/^\d{4}-\d{2}$/.test(pedido)) return indisponivel();
    const relatorio = await buildCycleReport(
      c.var.db,
      householdId,
      pedido === "latest" ? null : pedido,
      agora(),
    );
    return relatorio === null ? indisponivel() : c.json(relatorio);
  });
  return rotas;
}
