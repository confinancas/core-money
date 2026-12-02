// Escolher quem é, depois de restaurar numa instalação nova (TASK-0108, modo cadastro; exige o código de primeiro acesso).
import type { RegistrationResponseJSON } from "@simplewebauthn/server";
import { Hono } from "hono";
import { deleteCookie, getCookie } from "hono/cookie";
import { sha256Hex } from "../../shared/access-code";
import { deviceNameFromUserAgent } from "../../shared/device-name";
import { newSessionToken, sessionExpiresAt, setSessionCookie } from "../auth/sessions";
import {
  type RegistroVerificado,
  registrationOptions,
  relyingParty,
  saveChallenge,
  takeChallenge,
  type WebAuthnVerifier,
} from "../auth/webauthn";
import type { AppEnv } from "../env";
import { apiError } from "../http/errors";
import { lerCorpo, respondeDadosInvalidos } from "../setup/chaves";
import { COOKIE_DA_CONFIGURACAO, requireSetupCode } from "../setup/state";

type Pessoa = { id: string; name: string; email: string | null; role: string };

export function setupClaimRoutes(webauthn: WebAuthnVerifier): Hono<AppEnv> {
  const rotas = new Hono<AppEnv>();

  rotas.get("/members", requireSetupCode(), async (c) => {
    const { results } = await c.var.db.$client
      .prepare("SELECT id, name, role FROM members ORDER BY role DESC, name")
      .all<{ id: string; name: string; role: string }>();
    return c.json({ members: results });
  });

  rotas.post("/claim/options", requireSetupCode(), async (c) => {
    const corpo = await lerCorpo(c);
    if (corpo === null || typeof corpo.memberId !== "string") return respondeDadosInvalidos(c);
    const pessoa = await c.var.db.$client
      .prepare("SELECT id, name, email, role FROM members WHERE id = ?")
      .bind(corpo.memberId)
      .first<Pessoa>();
    if (!pessoa) return apiError(c, 404, "membro_nao_encontrado", "Pessoa não encontrada.");
    const opcoes = await registrationOptions(relyingParty(c), {
      memberId: pessoa.id,
      name: pessoa.name,
      email: pessoa.email,
    });
    await saveChallenge(c, { purpose: "reivindicar", memberId: pessoa.id, challenge: opcoes.challenge });
    return c.json(opcoes, 200);
  });

  rotas.post("/claim/verify", requireSetupCode(), async (c) => {
    const corpo = await lerCorpo(c);
    if (corpo === null || typeof corpo.memberId !== "string") return respondeDadosInvalidos(c);
    if (typeof corpo.response !== "object" || corpo.response === null) return respondeDadosInvalidos(c);

    const desafio = await takeChallenge(c, "reivindicar");
    if (!desafio || desafio.memberId !== corpo.memberId) {
      return apiError(c, 400, "desafio_expirado", "Demorou demais. Toque em Criar passkey de novo.");
    }
    let registro: RegistroVerificado | null;
    try {
      registro = await webauthn.verifyRegistration({
        response: corpo.response as RegistrationResponseJSON,
        expectedChallenge: desafio.challenge,
        rp: relyingParty(c),
      });
    } catch {
      registro = null;
    }
    if (!registro) {
      return apiError(
        c,
        400,
        "passkey_invalida",
        "Não deu para confirmar a passkey. Toque em Criar passkey de novo.",
      );
    }

    const d1 = c.var.db.$client;
    const pessoa = await d1
      .prepare("SELECT id, name, email, role FROM members WHERE id = ?")
      .bind(corpo.memberId)
      .first<Pessoa>();
    if (!pessoa) return apiError(c, 404, "membro_nao_encontrado", "Pessoa não encontrada.");

    const agora = new Date();
    const agoraIso = agora.toISOString();
    const hash = await sha256Hex(getCookie(c, COOKIE_DA_CONFIGURACAO) ?? "");
    const token = newSessionToken();
    const tokenHash = await sha256Hex(token);
    // Um lote só. O código é gasto agora, e a passkey só entra se ele foi gasto neste lote e ainda não há passkey
    // nenhuma (numa instalação restaurada ninguém tem): duas pessoas ao mesmo tempo gravam uma passkey só.
    const resultados = await d1.batch([
      d1
        .prepare(
          "UPDATE invites SET used_at = ? WHERE kind = 'primeiro_acesso' AND token_hash = ? AND used_at IS NULL AND cancelled_at IS NULL",
        )
        .bind(agoraIso, hash),
      d1
        .prepare(
          "INSERT INTO passkeys (id, member_id, public_key, counter, transports, device_name, added_via, created_at, last_used_at) SELECT ?, ?, ?, ?, ?, ?, 'cadastro', ?, NULL WHERE EXISTS (SELECT 1 FROM invites WHERE kind = 'primeiro_acesso' AND token_hash = ? AND used_at = ?) AND EXISTS (SELECT 1 FROM members WHERE id = ?) AND NOT EXISTS (SELECT 1 FROM passkeys)",
        )
        .bind(
          registro.id,
          pessoa.id,
          registro.publicKey,
          registro.counter,
          registro.transports === null ? null : JSON.stringify(registro.transports),
          deviceNameFromUserAgent(c.req.header("user-agent")),
          agoraIso,
          hash,
          agoraIso,
          pessoa.id,
        ),
      d1
        .prepare(
          "INSERT INTO sessions (token_hash, member_id, passkey_id, created_at, last_seen_at, expires_at, notices_seen_at) SELECT ?, ?, ?, ?, ?, ?, NULL WHERE EXISTS (SELECT 1 FROM passkeys WHERE id = ? AND member_id = ?)",
        )
        .bind(
          tokenHash,
          pessoa.id,
          registro.id,
          agoraIso,
          agoraIso,
          sessionExpiresAt(agora),
          registro.id,
          pessoa.id,
        ),
    ]);
    if (resultados[1]?.meta.changes !== 1) {
      return apiError(
        c,
        409,
        "configuracao_concluida",
        "Outra pessoa acabou de entrar. Entre com a passkey dela.",
      );
    }
    setSessionCookie(c, token);
    deleteCookie(c, COOKIE_DA_CONFIGURACAO, { path: "/api" });
    return c.json({ member: pessoa }, 201);
  });

  return rotas;
}
