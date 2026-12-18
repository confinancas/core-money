import { Hono } from "hono";
import { contasComSaldo, SQL_CONTAS_COM_SALDO } from "../accounts/saldos";
import type { AppEnv } from "../env";
import { getSession, requireHousehold, type SessionResolver } from "../household/context";

// GET /api/balances (TASK-0225): as contas com saldo do lar da sessão, para a tela Saldo em conta.
export function saldosRoutes(resolveSession: SessionResolver): Hono<AppEnv> {
  const rotas = new Hono<AppEnv>();
  rotas.use(requireHousehold(resolveSession));
  rotas.get("/", async (c) => {
    const { householdId } = getSession(c);
    const resultado = await c.var.db.$client.prepare(SQL_CONTAS_COM_SALDO).bind(householdId).all();
    return c.json({ accounts: contasComSaldo(resultado) });
  });
  return rotas;
}
