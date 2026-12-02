import { env } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDb } from "../../../src/worker/db/client";
import { newMeter } from "../../../src/worker/db/metered-d1";
import type { Env } from "../../../src/worker/env";
import { sendPendingPushes } from "../../../src/worker/push/send-pending";
import { criaLarDeDuas } from "../helpers/aparelhos";
import { semearPronto } from "../helpers/app";
import { ambienteComVapid, inscreveAparelho } from "../helpers/push";

// Envio por push (TASK-0704), com D1 local e o serviço de push sempre falso. Cenários 2 a 6 e 12.
const AGORA = new Date("2026-12-01T15:00:00.000Z");
const horasAtras = (h: number) => new Date(AGORA.getTime() - h * 3600_000).toISOString();
const ENDPOINT_A = "https://fcm.googleapis.com/fcm/send/TEST-token-a";
const ENDPOINT_B = "https://web.push.apple.com/TEST-token-b";
const ENDPOINT_C = "https://updates.push.services.mozilla.com/wpush/v2/TEST-token-c";

async function notificacao(
  householdId: string,
  id: string,
  criadaEm: string,
  titulo = `[TEST] Título ${id}`,
) {
  await env.DB.prepare(
    "INSERT INTO notifications (id, household_id, kind, title, body, link, dedupe_key, created_at) VALUES (?, ?, 'vencimento', ?, '[TEST] corpo', '/contas', ?, ?)",
  )
    .bind(id, householdId, titulo, `d-${id}`, criadaEm)
    .run();
}

const pushedAt = async (id: string) =>
  (
    await env.DB.prepare("SELECT pushed_at FROM notifications WHERE id = ?")
      .bind(id)
      .first<{ pushed_at: string | null }>()
  )?.pushed_at ?? null;
const subs = async () =>
  (await env.DB.prepare("SELECT COUNT(*) AS n FROM push_subscriptions").first<{ n: number }>())?.n ?? 0;

let ambiente: Env;
let casa: Awaited<ReturnType<typeof criaLarDeDuas>>;

beforeEach(async () => {
  await semearPronto(env.DB);
  casa = await criaLarDeDuas();
  ambiente = await ambienteComVapid();
});
afterEach(() => vi.restoreAllMocks());

const fetchCom = (status: (url: string) => number) =>
  vi.fn(
    async (url: string | URL | Request, _init?: RequestInit) =>
      new Response(null, { status: status(String(url)) }),
  );
const rodar = (doFetch: ReturnType<typeof fetchCom>, maxCalls = 20) =>
  sendPendingPushes(
    ambiente,
    AGORA,
    maxCalls,
    createDb(env.DB, newMeter()),
    doFetch as unknown as typeof fetch,
  );

describe("sendPendingPushes", () => {
  it("cenário 2 e 12: uma notificação vai a cada aparelho do lar (dos dois parceiros), cifrada, e marca pushed_at", async () => {
    await notificacao(casa.householdId, "n1", horasAtras(0.5));
    await inscreveAparelho(casa.titularId, ENDPOINT_A, horasAtras(5));
    await inscreveAparelho(casa.conjugeId, ENDPOINT_B, horasAtras(4));
    const f = fetchCom(() => 201);

    const r = await rodar(f);

    expect(r.sent).toBe(2);
    expect(f.mock.calls.map((c) => String(c[0])).sort()).toEqual([ENDPOINT_A, ENDPOINT_B].sort());
    const init = f.mock.calls[0]?.[1] as RequestInit;
    const cab = init.headers as Record<string, string>;
    expect(cab["Content-Encoding"]).toBe("aes128gcm");
    expect(cab.TTL).toBe("86400");
    expect(cab.Authorization).toMatch(/^vapid t=.+, k=/);
    expect((init.body as Uint8Array).length).toBeGreaterThan(86);
    expect(await pushedAt("n1")).toBe(AGORA.toISOString());
  });

  it("cenário 4: a segunda execução não reenvia", async () => {
    await notificacao(casa.householdId, "n1", horasAtras(0.5));
    await inscreveAparelho(casa.titularId, ENDPOINT_A, horasAtras(5));
    const f = fetchCom(() => 201);
    await rodar(f);
    await rodar(f);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("cenário 3: três notificações viram um push só, 'novas notificações', e as três são marcadas", async () => {
    for (const i of [1, 2, 3]) await notificacao(casa.householdId, `n${i}`, horasAtras(1 - i / 10));
    await inscreveAparelho(casa.titularId, ENDPOINT_A, horasAtras(5));
    const f = fetchCom(() => 201);
    await rodar(f);
    expect(f).toHaveBeenCalledTimes(1);
    for (const i of [1, 2, 3]) expect(await pushedAt(`n${i}`)).not.toBeNull();
  });

  it("cenário 5: notificação com mais de 2 horas não vira push", async () => {
    await notificacao(casa.householdId, "velha", horasAtras(3));
    await inscreveAparelho(casa.titularId, ENDPOINT_A, horasAtras(5));
    const f = fetchCom(() => 201);
    await rodar(f);
    expect(f).not.toHaveBeenCalled();
    expect(await pushedAt("velha")).toBeNull();
  });

  it("cenário 6: 410 apaga só a inscrição vencida; as outras continuam", async () => {
    await notificacao(casa.householdId, "n1", horasAtras(0.5));
    await inscreveAparelho(casa.titularId, ENDPOINT_A, horasAtras(5));
    await inscreveAparelho(casa.conjugeId, ENDPOINT_B, horasAtras(4));
    await inscreveAparelho(casa.conjugeId, ENDPOINT_C, horasAtras(3));
    const f = fetchCom((url) => (url === ENDPOINT_A ? 410 : url === ENDPOINT_B ? 503 : 201));
    await rodar(f);
    const restantes = (
      await env.DB.prepare("SELECT endpoint FROM push_subscriptions").all<{ endpoint: string }>()
    ).results
      .map((l) => l.endpoint)
      .sort();
    // 503 mantém a inscrição, sem nova tentativa: a notificação também fica marcada.
    expect(restantes).toEqual([ENDPOINT_B, ENDPOINT_C].sort());
    expect(await pushedAt("n1")).not.toBeNull();
  });

  it("assina o JWT uma vez por origem, mesmo com aparelhos da mesma origem enviando em paralelo", async () => {
    await notificacao(casa.householdId, "n1", horasAtras(0.5));
    await inscreveAparelho(casa.titularId, ENDPOINT_A, horasAtras(5));
    await inscreveAparelho(casa.titularId, `${ENDPOINT_A}-2`, horasAtras(4));
    await inscreveAparelho(casa.conjugeId, `${ENDPOINT_A}-3`, horasAtras(3));
    await inscreveAparelho(casa.conjugeId, ENDPOINT_B, horasAtras(2));
    const assinar = vi.spyOn(crypto.subtle, "sign");
    await rodar(fetchCom(() => 201));
    // Duas origens (fcm e apple): duas assinaturas, e não quatro.
    expect(assinar).toHaveBeenCalledTimes(2);
  });

  it("sem inscrição no lar, ou sem VAPID, não faz chamada nenhuma", async () => {
    await notificacao(casa.householdId, "n1", horasAtras(0.5));
    const f = fetchCom(() => 201);
    expect((await rodar(f)).calls).toBeLessThanOrEqual(1);
    await inscreveAparelho(casa.titularId, ENDPOINT_A, horasAtras(5));
    ambiente = { ...ambiente, VAPID_PRIVATE_KEY: undefined };
    expect(await rodar(f)).toEqual({ sent: 0, calls: 0 });
    expect(f).not.toHaveBeenCalled();
    expect(await pushedAt("n1")).toBeNull();
  });

  it("respeita maxCalls: sem folga para as inscrições, nada é enviado nem marcado", async () => {
    await notificacao(casa.householdId, "n1", horasAtras(0.5));
    await inscreveAparelho(casa.titularId, ENDPOINT_A, horasAtras(5));
    await inscreveAparelho(casa.conjugeId, ENDPOINT_B, horasAtras(4));
    const f = fetchCom(() => 201);
    const r = await rodar(f, 4);
    expect(f).not.toHaveBeenCalled();
    expect(r.calls).toBeLessThanOrEqual(4);
    expect(await pushedAt("n1")).toBeNull();
  });

  it("não escreve endpoint nem carga em nenhum console", async () => {
    const espioes = (["log", "info", "warn", "error", "debug"] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => undefined),
    );
    await notificacao(casa.householdId, "n1", horasAtras(0.5), "[TEST] titulo-secreto-da-carga");
    await inscreveAparelho(casa.titularId, ENDPOINT_A, horasAtras(5));
    await rodar(fetchCom(() => 201));
    const saida = JSON.stringify(espioes.flatMap((e) => e.mock.calls));
    expect(saida).not.toContain("TEST-token-a");
    expect(saida).not.toContain("titulo-secreto-da-carga");
    expect(saida).toContain("sent");
  });

  it("falha de rede no serviço de push não derruba a execução", async () => {
    await notificacao(casa.householdId, "n1", horasAtras(0.5));
    await inscreveAparelho(casa.titularId, ENDPOINT_A, horasAtras(5));
    const f = vi.fn(async () => {
      throw new Error("rede");
    });
    await expect(rodar(f as never)).resolves.toMatchObject({ sent: 0 });
    expect(await subs()).toBe(1);
  });
});
