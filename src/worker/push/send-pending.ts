// Envio das notificações novas por push (TASK-0704), tarefa leve do cron depois do Insight do dia. Por lar: uma leitura
// em lote (notificações sem push das últimas 2 horas e as inscrições dos membros), os envios em paralelo e uma escrita
// em lote (pushed_at e as inscrições recusadas). Só lares com inscrição entram. Logs: só contagens e códigos de resposta.
import { createDb, type Db } from "../db/client";
import { newMeter } from "../db/metered-d1";
import type { Env } from "../env";
import { lerVapid, sendPush, vapidAuthorization } from "./webpush";

export const JANELA_DO_PUSH_MS = 2 * 60 * 60 * 1000;
const POR_LAR = 10;
const LIMITE_DA_CARGA = 1000;

type Pendente = { id: string; title: string; body: string; link: string };
type Sub = { id: string; endpoint: string; p256dh: string; auth: string };

const corta = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

// Uma notificação vai como ela é; várias viram um aviso só.
export function montarCarga(pendentes: Pendente[]): string {
  const primeira = pendentes[0];
  if (primeira === undefined) return "";
  const montar = (limite: number) =>
    JSON.stringify(
      pendentes.length === 1
        ? {
            title: corta(primeira.title, 100),
            body: corta(primeira.body, limite),
            link: primeira.link,
            tag: primeira.id,
          }
        : {
            title: `${pendentes.length} novas notificações`,
            body: corta(
              pendentes
                .slice(0, 2)
                .map((p) => p.title)
                .join(" · "),
              limite,
            ),
            link: "/notificacoes",
            tag: "matrimoney-varias",
          },
    );
  let limite = 200;
  let carga = montar(limite);
  // Caracteres de vários bytes: encolhe o corpo até a carga caber em 1 KB.
  while (new TextEncoder().encode(carga).length > LIMITE_DA_CARGA && limite > 10) {
    limite -= 20;
    carga = montar(limite);
  }
  return carga;
}

export async function sendPendingPushes(
  env: Env,
  now: Date,
  maxCalls: number,
  dbMedido?: Db,
  doFetch: typeof fetch = (...args) => globalThis.fetch(...args),
): Promise<{ sent: number; calls: number }> {
  const vapid = lerVapid(env);
  if (vapid === null || maxCalls < 3) return { sent: 0, calls: 0 };
  const db = dbMedido ?? createDb(env.DB, newMeter());
  const desde = new Date(now.getTime() - JANELA_DO_PUSH_MS).toISOString();
  let calls = 1;
  let sent = 0;
  const codigos: Record<string, number> = {};
  const autorizacoes = new Map<string, Promise<string>>();

  const lares = await db.$client
    .prepare(
      `SELECT DISTINCT n.household_id AS id FROM notifications AS n
       WHERE n.pushed_at IS NULL AND n.created_at >= ?
         AND EXISTS (SELECT 1 FROM push_subscriptions AS s JOIN members AS m ON m.id = s.member_id
                     WHERE m.household_id = n.household_id)
       ORDER BY n.household_id LIMIT ?`,
    )
    .bind(desde, Math.max(1, Math.floor((maxCalls - 1) / 2)))
    .all<{ id: string }>();

  for (const lar of lares.results ?? []) {
    if (calls + 2 > maxCalls) break;
    const [pendentes, inscricoes] = await db.$client.batch([
      db.$client
        .prepare(
          `SELECT id, title, body, link FROM notifications WHERE household_id = ? AND pushed_at IS NULL AND created_at >= ?
           ORDER BY created_at, id LIMIT ?`,
        )
        .bind(lar.id, desde, POR_LAR),
      db.$client
        .prepare(
          `SELECT s.id AS id, s.endpoint AS endpoint, s.p256dh AS p256dh, s.auth AS auth
           FROM push_subscriptions AS s JOIN members AS m ON m.id = s.member_id WHERE m.household_id = ?
           ORDER BY s.created_at, s.id LIMIT ?`,
        )
        .bind(lar.id, POR_LAR),
    ]);
    calls += 1;
    const notificacoes = (pendentes?.results ?? []) as Pendente[];
    const subs = (inscricoes?.results ?? []) as Sub[];
    // Cada inscrição é uma chamada externa, mais a escrita final.
    if (notificacoes.length === 0 || subs.length === 0 || calls + subs.length + 1 > maxCalls) continue;

    const carga = montarCarga(notificacoes);
    const respostas = await Promise.all(
      subs.map(async (sub) => {
        const origem = new URL(sub.endpoint).origin;
        // A promessa fica no mapa: aparelhos da mesma origem em paralelo assinam uma vez só.
        let autorizacao = autorizacoes.get(origem);
        if (autorizacao === undefined) {
          autorizacao = vapidAuthorization(sub.endpoint, vapid, now);
          autorizacoes.set(origem, autorizacao);
        }
        return { sub, resposta: await sendPush(sub, carga, await autorizacao, doFetch) };
      }),
    );
    calls += subs.length;
    const recusadas: string[] = [];
    for (const { sub, resposta } of respostas) {
      codigos[resposta.status] = (codigos[resposta.status] ?? 0) + 1;
      if (resposta.apagar) recusadas.push(sub.id);
      else if (resposta.status >= 200 && resposta.status < 300) sent += 1;
    }
    await db.$client.batch([
      db.$client
        .prepare(
          "UPDATE notifications SET pushed_at = ? WHERE household_id = ? AND id IN (SELECT value FROM json_each(?))",
        )
        .bind(now.toISOString(), lar.id, JSON.stringify(notificacoes.map((n) => n.id))),
      db.$client
        .prepare("DELETE FROM push_subscriptions WHERE id IN (SELECT value FROM json_each(?))")
        .bind(JSON.stringify(recusadas)),
    ]);
    calls += 1;
  }
  if (Object.keys(codigos).length > 0) console.log("push enviado", { sent, codigos });
  return { sent, calls };
}
