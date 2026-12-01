import { Hono } from "hono";
import type { AppEnv } from "../env";
import { getSession, requireHousehold, type SessionResolver } from "../household/context";
import { apiError } from "../http/errors";
import { CycleNotFoundError, getCycleSummary } from "./summary";

// GET /api/cycle/summary[?cycleKey=AAAA-MM] (TASK-0804). Sessão obrigatória; tudo do lar da sessão.
export function cicloResumoRoutes(
  resolveSession: SessionResolver,
  agora: () => Date = () => new Date(),
): Hono<AppEnv> {
  const rotas = new Hono<AppEnv>();
  rotas.use(requireHousehold(resolveSession));

  rotas.get("/summary", async (c) => {
    const { householdId } = getSession(c);
    const cycleKey = c.req.query("cycleKey");
    if (cycleKey !== undefined && !/^\d{4}-\d{2}$/.test(cycleKey)) {
      return apiError(c, 400, "validacao", undefined, { fields: { cycleKey: "Use o formato AAAA-MM." } });
    }
    try {
      return c.json(await getCycleSummary(c.var.db, householdId, { cycleKey, now: agora() }));
    } catch (erro) {
      if (erro instanceof CycleNotFoundError) return apiError(c, 404, "ciclo_inexistente", erro.message);
      throw erro;
    }
  });
  return rotas;
}
