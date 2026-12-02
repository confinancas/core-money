import { Hono } from "hono";
import { todayInSaoPaulo } from "../../shared/sao-paulo-date";
import type { AppEnv } from "../env";
import { contextoDoCiclo, loadHome } from "../home/queries";
import { getSession, requireHousehold, type SessionResolver } from "../household/context";

// GET /api/home (TASK-0401): sessão obrigatória, tudo do lar da sessão.
export function inicioRoutes(
  resolveSession: SessionResolver,
  agora: () => Date = () => new Date(),
): Hono<AppEnv> {
  const rotas = new Hono<AppEnv>();
  rotas.use(requireHousehold(resolveSession));

  rotas.get("/", async (c) => {
    const { householdId } = getSession(c);
    const hoje = todayInSaoPaulo(agora());
    const contexto = await contextoDoCiclo(c.var.db, householdId, hoje);
    return c.json(await loadHome(c.var.db, householdId, hoje, contexto));
  });
  return rotas;
}
