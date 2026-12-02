import { Hono } from "hono";
import { todayInSaoPaulo } from "../../shared/cycle";
import type { AppEnv } from "../env";
import { getSession, requireHousehold, type SessionResolver } from "../household/context";
import { apiError } from "../http/errors";
import { buildCycleReport, listValidCycles } from "../reports/cycle-report";
import { listCyclePix } from "../reports/pix";

// GET /api/reports/latest e /api/reports/:cycleKey (TASK-1001): só ciclos fechados do lar da sessão.
export function relatoriosRoutes(
  resolveSession: SessionResolver,
  agora: () => Date = () => new Date(),
): Hono<AppEnv> {
  const rotas = new Hono<AppEnv>();
  rotas.use(requireHousehold(resolveSession));

  // GET /api/reports/latest/pix e /:cycleKey/pix (TASK-1003): ciclo atual incluso; sem chave, o último fechado.
  rotas.get("/:cycleKey/pix", async (c) => {
    const { householdId } = getSession(c);
    const pedido = c.req.param("cycleKey");
    const indisponivel = () => apiError(c, 404, "ciclo_indisponivel", "Não há Pix para mostrar neste ciclo.");
    if (pedido !== "latest" && !/^\d{4}-\d{2}$/.test(pedido)) return indisponivel();
    const agoraDoPedido = agora();
    let chave = pedido;
    if (pedido === "latest") {
      const validos = await listValidCycles(c.var.db, householdId, todayInSaoPaulo(agoraDoPedido));
      const ultimo = validos[validos.length - 1];
      if (ultimo === undefined) return indisponivel();
      chave = ultimo.key;
    }
    const pix = await listCyclePix(c.var.db, householdId, chave, agoraDoPedido);
    return pix === null ? indisponivel() : c.json(pix);
  });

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
