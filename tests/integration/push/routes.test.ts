import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../../src/worker/app";
import { COOKIE_DO_CONJUGE, COOKIE_DO_TITULAR, criaLarDeDuas } from "../helpers/aparelhos";
import { callApi, semearPronto } from "../helpers/app";
import { ambienteComVapid, chavesDeAparelho } from "../helpers/push";

// Rotas do push (TASK-0704): config, inscrição por aparelho e pessoa, limite de 5, remoção só da própria.
const ENDPOINT = "https://fcm.googleapis.com/fcm/send/TEST-token-rota";

let casa: Awaited<ReturnType<typeof criaLarDeDuas>>;
beforeEach(async () => {
  await semearPronto(env.DB);
  casa = await criaLarDeDuas();
});

const corpo = async (endpoint = ENDPOINT) => ({ endpoint, keys: await chavesDeAparelho() });
const donoDe = async (endpoint: string) =>
  (
    await env.DB.prepare("SELECT member_id FROM push_subscriptions WHERE endpoint = ?").bind(endpoint).first<{
      member_id: string;
    }>()
  )?.member_id;

describe("GET /api/push/config", () => {
  it("com VAPID, devolve enabled e a chave pública, e nunca a privada", async () => {
    const amb = await ambienteComVapid();
    const r = await callApi(
      createApp(),
      "GET",
      "/api/push/config",
      undefined,
      { cookie: COOKIE_DO_TITULAR },
      amb,
    );
    expect(r.status).toBe(200);
    const json = (await r.json()) as Record<string, unknown>;
    expect(json).toEqual({ enabled: true, publicKey: amb.VAPID_PUBLIC_KEY });
  });

  it("sem VAPID, enabled false, e as outras rotas respondem 404 push_desligado", async () => {
    const app = createApp();
    const c = { cookie: COOKIE_DO_TITULAR };
    const cfg = await callApi(app, "GET", "/api/push/config", undefined, c);
    expect(await cfg.json()).toEqual({ enabled: false });
    const post = await callApi(app, "POST", "/api/push/subscriptions", await corpo(), c);
    expect(post.status).toBe(404);
    expect(await post.json()).toMatchObject({ error: "push_desligado" });
    const del = await callApi(app, "DELETE", "/api/push/subscriptions", { endpoint: ENDPOINT }, c);
    expect(del.status).toBe(404);
  });

  it("sem sessão, 401", async () => {
    expect((await callApi(createApp(), "GET", "/api/push/config")).status).toBe(401);
  });
});

describe("/api/push/subscriptions", () => {
  it("cenário 1: grava a inscrição da pessoa da sessão; o mesmo endpoint de novo atualiza dono e chaves", async () => {
    const amb = await ambienteComVapid();
    const app = createApp();
    const a = await callApi(
      app,
      "POST",
      "/api/push/subscriptions",
      await corpo(),
      { cookie: COOKIE_DO_TITULAR },
      amb,
    );
    expect(a.status).toBe(201);
    expect(await donoDe(ENDPOINT)).toBe(casa.titularId);
    const novo = await corpo();
    const b = await callApi(app, "POST", "/api/push/subscriptions", novo, { cookie: COOKIE_DO_CONJUGE }, amb);
    expect(b.status).toBe(201);
    expect(await donoDe(ENDPOINT)).toBe(casa.conjugeId);
    const linha = await env.DB.prepare("SELECT p256dh, COUNT(*) AS n FROM push_subscriptions").first<{
      p256dh: string;
      n: number;
    }>();
    expect(linha).toEqual({ p256dh: novo.keys.p256dh, n: 1 });
  });

  it("cenário 11: endpoint fora da lista dá 400 e nada é gravado", async () => {
    const amb = await ambienteComVapid();
    const r = await callApi(
      createApp(),
      "POST",
      "/api/push/subscriptions",
      await corpo("https://evil.example.com/push"),
      { cookie: COOKIE_DO_TITULAR },
      amb,
    );
    expect(r.status).toBe(400);
    expect(await r.json()).toMatchObject({ error: "endpoint_invalido" });
    expect(
      (await env.DB.prepare("SELECT COUNT(*) AS n FROM push_subscriptions").first<{ n: number }>())?.n,
    ).toBe(0);
  });

  it("chaves malformadas dão 400", async () => {
    const amb = await ambienteComVapid();
    const r = await callApi(
      createApp(),
      "POST",
      "/api/push/subscriptions",
      { endpoint: ENDPOINT, keys: { p256dh: "curta", auth: "curta" } },
      { cookie: COOKIE_DO_TITULAR },
      amb,
    );
    expect(r.status).toBe(400);
  });

  it("mais de 5 por pessoa apaga as mais antigas", async () => {
    const amb = await ambienteComVapid();
    let t = Date.parse("2026-12-01T10:00:00Z");
    const app = createApp({
      agora: () => {
        t += 60_000;
        return new Date(t);
      },
    });
    for (let i = 0; i < 7; i++) {
      const r = await callApi(
        app,
        "POST",
        "/api/push/subscriptions",
        await corpo(`https://fcm.googleapis.com/fcm/send/TEST-${i}`),
        { cookie: COOKIE_DO_TITULAR },
        amb,
      );
      expect(r.status).toBe(201);
    }
    const restantes = (
      await env.DB.prepare("SELECT endpoint FROM push_subscriptions").all<{ endpoint: string }>()
    ).results
      .map((l) => l.endpoint.slice(-1))
      .sort();
    expect(restantes).toEqual(["2", "3", "4", "5", "6"]);
  });

  it("cenário 12: DELETE só apaga a inscrição da própria pessoa (a de outra dá 404)", async () => {
    const amb = await ambienteComVapid();
    const app = createApp();
    await callApi(app, "POST", "/api/push/subscriptions", await corpo(), { cookie: COOKIE_DO_TITULAR }, amb);
    const alheio = await callApi(
      app,
      "DELETE",
      "/api/push/subscriptions",
      { endpoint: ENDPOINT },
      { cookie: COOKIE_DO_CONJUGE },
      amb,
    );
    expect(alheio.status).toBe(404);
    expect(await donoDe(ENDPOINT)).toBe(casa.titularId);
    const proprio = await callApi(
      app,
      "DELETE",
      "/api/push/subscriptions",
      { endpoint: ENDPOINT },
      { cookie: COOKIE_DO_TITULAR },
      amb,
    );
    expect(proprio.status).toBe(204);
    expect(await donoDe(ENDPOINT)).toBeUndefined();
  });
});
