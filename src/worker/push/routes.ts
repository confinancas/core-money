// Rotas do push (TASK-0704): config pública da chave, inscrição e remoção do aparelho. Sessão obrigatória.
import { Hono } from "hono";
import { fromBase64Url } from "../../shared/push/base64url";
import type { AppEnv } from "../env";
import { getSession, requireHousehold, type SessionResolver } from "../household/context";
import { apiError } from "../http/errors";
import { endpointAceito } from "./endpoint";
import { lerVapid } from "./webpush";

const MAXIMO_POR_PESSOA = 5;

const ehObjeto = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export function pushRoutes(
  resolveSession: SessionResolver,
  agora: () => Date = () => new Date(),
): Hono<AppEnv> {
  const rotas = new Hono<AppEnv>();
  rotas.use(requireHousehold(resolveSession));

  rotas.get("/config", (c) => {
    const vapid = lerVapid(c.env);
    return c.json(vapid ? { enabled: true, publicKey: vapid.publicKey } : { enabled: false }, 200);
  });

  rotas.post("/subscriptions", async (c) => {
    if (lerVapid(c.env) === null) return apiError(c, 404, "push_desligado");
    const { memberId } = getSession(c);
    const corpo: unknown = await c.req.json().catch(() => undefined);
    if (!ehObjeto(corpo) || !ehObjeto(corpo.keys)) return apiError(c, 400, "corpo_invalido");
    const { endpoint } = corpo;
    const { p256dh, auth } = corpo.keys;
    if (!endpointAceito(endpoint)) return apiError(c, 400, "endpoint_invalido");
    if (typeof p256dh !== "string" || typeof auth !== "string") return apiError(c, 400, "corpo_invalido");
    if (fromBase64Url(p256dh)?.length !== 65 || fromBase64Url(auth)?.length !== 16) {
      return apiError(c, 400, "corpo_invalido");
    }
    // Mesmo endpoint de novo: atualiza dono e chaves. O id novo fica fora do conflito (CLAUDE.md). Depois, só as 5 mais novas.
    await c.var.db.$client.batch([
      c.var.db.$client
        .prepare(
          `INSERT INTO push_subscriptions (id, member_id, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT (endpoint) DO UPDATE SET member_id = excluded.member_id, p256dh = excluded.p256dh,
             auth = excluded.auth, created_at = excluded.created_at`,
        )
        .bind(crypto.randomUUID(), memberId, endpoint, p256dh, auth, agora().toISOString()),
      c.var.db.$client
        .prepare(
          `DELETE FROM push_subscriptions WHERE member_id = ? AND id NOT IN
             (SELECT id FROM push_subscriptions WHERE member_id = ? ORDER BY created_at DESC, id DESC LIMIT ?)`,
        )
        .bind(memberId, memberId, MAXIMO_POR_PESSOA),
    ]);
    return c.body(null, 201);
  });

  rotas.delete("/subscriptions", async (c) => {
    if (lerVapid(c.env) === null) return apiError(c, 404, "push_desligado");
    const { memberId } = getSession(c);
    const corpo: unknown = await c.req.json().catch(() => undefined);
    if (!ehObjeto(corpo) || typeof corpo.endpoint !== "string") return apiError(c, 400, "corpo_invalido");
    const resultado = await c.var.db.$client
      .prepare("DELETE FROM push_subscriptions WHERE endpoint = ? AND member_id = ?")
      .bind(corpo.endpoint, memberId)
      .run();
    if ((resultado.meta?.changes ?? 0) === 0) return apiError(c, 404, "inscricao_nao_encontrada");
    return c.body(null, 204);
  });

  return rotas;
}
