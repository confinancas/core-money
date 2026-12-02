import { env } from "cloudflare:test";
import { toBase64Url } from "../../../src/shared/push/base64url";
import type { Env } from "../../../src/worker/env";

// Ambiente de teste do push (TASK-0704): chaves VAPID geradas na hora, endpoints e chaves de aparelho fictícios.
export async function ambienteComVapid(): Promise<Env> {
  const par = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  return {
    ...(env as unknown as Env),
    VAPID_PUBLIC_KEY: toBase64Url(
      new Uint8Array((await crypto.subtle.exportKey("raw", par.publicKey)) as ArrayBuffer),
    ),
    VAPID_PRIVATE_KEY: JSON.stringify(await crypto.subtle.exportKey("jwk", par.privateKey)),
    VAPID_SUBJECT: "https://app.example.com",
  };
}

// Chaves de um aparelho: p256dh de 65 bytes e auth de 16.
export async function chavesDeAparelho(): Promise<{ p256dh: string; auth: string }> {
  const par = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ])) as CryptoKeyPair;
  return {
    p256dh: toBase64Url(new Uint8Array((await crypto.subtle.exportKey("raw", par.publicKey)) as ArrayBuffer)),
    auth: toBase64Url(crypto.getRandomValues(new Uint8Array(16))),
  };
}

export async function inscreveAparelho(
  memberId: string,
  endpoint: string,
  criadaEm: string,
): Promise<string> {
  const { p256dh, auth } = await chavesDeAparelho();
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO push_subscriptions (id, member_id, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?, ?)",
  )
    .bind(id, memberId, endpoint, p256dh, auth, criadaEm)
    .run();
  return id;
}
