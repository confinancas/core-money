// Execução dos geradores de notificação (TASK-0702). Por lar: uma leitura em lote (ciclo de hoje e as consultas dos
// geradores ligados), o resumo do ciclo se algum gerador precisar, o `build` em JavaScript e uma escrita em lote. Idempotente
// pela chave (lar, dedupe_key); o horário concluído fica em households.notifications_slot.
import type { CycleSummary } from "../../shared/cycle-summary";
import { todayInSaoPaulo } from "../../shared/sao-paulo-date";
import { getCycleSummary } from "../cycle/summary";
import { createDb, type Db } from "../db/client";
import { newMeter } from "../db/metered-d1";
import type { Env } from "../env";
import { GERADORES } from "./generators";
import type { CicloDeHoje, GeneratorCtx, NotificationRow } from "./generators/types";
import { notificationInsertStatements } from "./insert";
import { currentSlot } from "./slots";

// Reserva por lar: o lote de leitura, o resumo do ciclo (nominal) e o lote de escrita.
export const CHAMADAS_POR_LAR = 5;
// Chamadas ao D1 que a tarefa do cron pode gastar por execução (o plano gratuito dá 50 por execução, divididas com as outras).
export const CHAMADAS_DOS_GERADORES = 15;
const DIAS_DE_RETENCAO = 180;
const LIMPEZA_POR_EXECUCAO = 200;
// Lembretes: dizem como o lar está agora, então o não lido anterior perde o sentido.
const LEMBRETES = ["pendencias", "meta_dia"] as const;

type LarDaVez = { id: string; member_count: number; off: string | null };

export async function runNotificationGenerators(
  env: Env,
  now: Date,
  maxCalls: number,
  dbMedido?: Db,
): Promise<{ created: number; calls: number }> {
  const slot = currentSlot(now);
  if (slot === null) return { created: 0, calls: 0 };
  const inicio = Date.now();
  const db = dbMedido ?? createDb(env.DB, newMeter());
  const hoje = todayInSaoPaulo(now);
  const nowIso = now.toISOString();
  const marca = `${hoje}:${slot}`;
  const porTipo: Record<string, number> = {};
  let created = 0;
  let calls = 1;

  // Os lares que ainda não concluíram este horário, já com as preferências desligadas (uma ida só).
  const lares = await db.$client
    .prepare(
      `SELECT h.id AS id, (SELECT COUNT(*) FROM members AS m WHERE m.household_id = h.id) AS member_count,
         (SELECT group_concat(p.kind) FROM notification_prefs AS p WHERE p.household_id = h.id AND p.enabled = 0) AS off
       FROM households AS h WHERE h.notifications_slot IS NOT ? ORDER BY h.id LIMIT ?`,
    )
    .bind(marca, Math.max(1, Math.floor((maxCalls - 1) / CHAMADAS_POR_LAR)))
    .all<LarDaVez>();

  for (const lar of lares.results ?? []) {
    if (calls + CHAMADAS_POR_LAR > maxCalls) break;
    try {
      const off = new Set((lar.off ?? "").split(","));
      const ctx: GeneratorCtx = {
        householdId: lar.id,
        today: hoje,
        nowIso,
        slot,
        memberCount: lar.member_count,
      };
      const ligados = GERADORES.filter((g) => g.slots.includes(slot) && !off.has(g.kind));

      const consultas = ligados.map((g) => g.queries(db, ctx));
      const lote = await db.$client.batch([
        db.$client
          .prepare(
            "SELECT key, ends_on, balance_closed_at FROM cycles WHERE household_id = ? AND starts_on <= ? AND ends_on >= ?",
          )
          .bind(lar.id, hoje, hoje),
        ...consultas.flat(),
      ]);
      calls += 1;
      const ciclo = ((lote[0]?.results ?? [])[0] as CicloDeHoje | undefined) ?? null;
      let posicao = 1;
      const resultados = consultas.map((c) => {
        const fatia = lote.slice(posicao, posicao + c.length);
        posicao += c.length;
        return fatia;
      });

      let cycle: CycleSummary | undefined;
      if (ligados.some((g, i) => g.needsCycle?.(ctx, resultados[i] ?? [], ciclo))) {
        try {
          cycle = await getCycleSummary(db, lar.id, { now });
        } catch (erro) {
          // Sem o resumo, só os geradores que dependem dele ficam sem avisar; só o nome do erro vai para o log.
          console.error("notificações: resumo do ciclo falhou", erro instanceof Error ? erro.name : "erro");
        }
        calls += 2;
      }

      const linhas: NotificationRow[] = ligados.flatMap((g, i) =>
        g.build(ctx, resultados[i] ?? [], { cycle }),
      );

      const escritas: D1PreparedStatement[] = [];
      const lembretesLigados = LEMBRETES.filter((k) => !off.has(k));
      if (lembretesLigados.length > 0) {
        escritas.push(
          db.$client
            .prepare(
              `DELETE FROM notifications WHERE household_id = ? AND kind IN (${lembretesLigados.map(() => "?").join(", ")})
                 AND read_at IS NULL AND dedupe_key NOT IN (?, ?)`,
            )
            .bind(lar.id, ...lembretesLigados, `pendencias:${marca}`, `meta_dia:${marca}`),
        );
      }
      const inicioDasInsercoes = escritas.length;
      escritas.push(...notificationInsertStatements(db, linhas));
      escritas.push(
        db.$client.prepare("UPDATE households SET notifications_slot = ? WHERE id = ?").bind(marca, lar.id),
        db.$client
          .prepare(
            "DELETE FROM notifications WHERE id IN (SELECT id FROM notifications WHERE household_id = ? AND created_at < ? LIMIT ?)",
          )
          .bind(
            lar.id,
            new Date(now.getTime() - DIAS_DE_RETENCAO * 86_400_000).toISOString(),
            LIMPEZA_POR_EXECUCAO,
          ),
      );
      const gravado = await db.$client.batch(escritas);
      calls += 1;
      linhas.forEach((linha, i) => {
        if ((gravado[inicioDasInsercoes + i]?.meta.changes ?? 0) > 0) {
          created += 1;
          porTipo[linha.kind] = (porTipo[linha.kind] ?? 0) + 1;
        }
      });
    } catch (erro) {
      // Um lar com problema não deixa os outros sem aviso, e o horário dele não é marcado (a próxima execução tenta de novo).
      console.error("notificações: lar falhou", erro instanceof Error ? erro.name : "erro");
    }
  }

  if (created > 0) console.log("notificações:", JSON.stringify({ slot, porTipo, ms: Date.now() - inicio }));
  return { created, calls };
}
