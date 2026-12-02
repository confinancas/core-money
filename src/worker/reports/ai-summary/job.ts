// Resumo do mês pela IA (TASK-1002): a cada disparo do cron, um passo da máquina de estados de cada lar com ciclo
// fechado sem resumo. Os números vêm do código (TASK-1001); a IA (Batch API) só escreve, e todo número do texto é
// conferido. Nada de texto, valor ou chave em log; `ai_batches.error` guarda só um código.
import { todayInSaoPaulo } from "../../../shared/sao-paulo-date";
import { createDb, type Db } from "../../db/client";
import { newMeter } from "../../db/metered-d1";
import type { Env } from "../../env";
import { type ClienteDeLote, criarCliente, type DepsDoInsight } from "../../insights/daily";
import { type LeituraDoSegredo, readSecret } from "../../security/secrets";
import { buildCycleReport } from "../cycle-report";
import { buildSummaryNumbers } from "./numbers";
import { buildBatchRequest, customIdDoResumo, SUMMARY_MODEL } from "./prompt";
import { validateNumbers } from "./validate";

export const CHAMADAS_DO_RESUMO = 4;
const LARES_POR_EXECUCAO = 10;
const MAXIMO_DE_TENTATIVAS = 3;
const ESPERA_DO_ERRO_MS = 6 * 60 * 60 * 1000;

type Linha = {
  household_id: string;
  cycle_key: string;
  ai_id: string | null;
  status: string | null;
  batch_id: string | null;
  numbers_json: string | null;
};

// Último ciclo fechado de cada lar, sem insight `mes`, e a linha do lote quando há: nenhuma, `enviado`, ou `erro` com
// menos de 3 tentativas e o último envio há mais de 6 h. Com tudo pronto, devolve zero linhas.
export const SQL_ALVOS = `SELECT c.household_id AS household_id, c.key AS cycle_key, b.id AS ai_id, b.status AS status,
    b.batch_id AS batch_id, b.numbers_json AS numbers_json
  FROM cycles AS c
  LEFT JOIN ai_batches AS b ON b.household_id = c.household_id AND b.purpose = 'resumo_mes' AND b.cycle_key = c.key
  WHERE c.ends_on < ?
    AND c.key = (SELECT MAX(c2.key) FROM cycles AS c2 WHERE c2.household_id = c.household_id AND c2.ends_on < ?)
    AND NOT EXISTS (SELECT 1 FROM insights AS i WHERE i.household_id = c.household_id AND i.kind = 'mes' AND i.cycle_key = c.key)
    AND (b.id IS NULL OR b.status = 'enviado'
      OR (b.status = 'erro' AND b.attempts < ${MAXIMO_DE_TENTATIVAS} AND b.submitted_at < ?))
  LIMIT ${LARES_POR_EXECUCAO}`;

const SQL_ENVIAR = `INSERT INTO ai_batches (id, household_id, purpose, cycle_key, batch_id, status, attempts, numbers_json, submitted_at)
  VALUES (?, ?, 'resumo_mes', ?, ?, 'enviado', 1, ?, ?)
  ON CONFLICT (household_id, purpose, cycle_key) DO UPDATE SET batch_id = excluded.batch_id, status = 'enviado',
    attempts = ai_batches.attempts + 1, error = NULL, numbers_json = excluded.numbers_json,
    submitted_at = excluded.submitted_at, ended_at = NULL`;

const SQL_FALHA = `INSERT INTO ai_batches (id, household_id, purpose, cycle_key, status, attempts, error, submitted_at)
  VALUES (?, ?, 'resumo_mes', ?, 'erro', 1, 'criar_lote', ?)
  ON CONFLICT (household_id, purpose, cycle_key) DO UPDATE SET status = 'erro', attempts = ai_batches.attempts + 1,
    error = 'criar_lote', submitted_at = excluded.submitted_at`;

const SQL_VAZIO = `INSERT INTO ai_batches (id, household_id, purpose, cycle_key, status, attempts, ended_at)
  VALUES (?, ?, 'resumo_mes', ?, 'vazio', 0, ?)
  ON CONFLICT (household_id, purpose, cycle_key) DO NOTHING`;

const SQL_MARCAR = `UPDATE ai_batches SET status = ?, error = ?, ended_at = ?
  WHERE household_id = ? AND purpose = 'resumo_mes' AND cycle_key = ? AND status = 'enviado'`;

const SQL_INSIGHT = `INSERT INTO insights (id, household_id, kind, cycle_key, local_date, text, data_json, status, batch_id,
    alert, created_at, updated_at)
  VALUES (?, ?, 'mes', ?, ?, ?, ?, 'pronto', ?, 0, ?, ?)
  ON CONFLICT (household_id, kind, local_date) DO NOTHING`;

type Lido = { ok: true; resumo: string; analiseTipos: string } | { ok: false; motivo: string };

// O resultado do lote do alvo: texto do JSON, ou o código do motivo da falha (sem conteúdo).
export function lerResultado(resultado: unknown): Lido {
  const r = resultado as
    | { type?: unknown; message?: { stop_reason?: unknown; content?: unknown } }
    | undefined;
  if (r?.type !== "succeeded") {
    return { ok: false, motivo: typeof r?.type === "string" ? r.type.slice(0, 20) : "sem_resultado" };
  }
  const parada = r.message?.stop_reason;
  if (parada === "refusal") return { ok: false, motivo: "refusal" };
  if (parada === "max_tokens") return { ok: false, motivo: "max_tokens" };
  const blocos = r.message?.content;
  if (parada !== "end_turn" || !Array.isArray(blocos)) return { ok: false, motivo: "parada" };
  const bloco = (blocos as { type?: unknown; text?: unknown }[]).find((b) => b?.type === "text");
  try {
    const j = JSON.parse(String(bloco?.text)) as { resumo?: unknown; analiseTipos?: unknown };
    if (
      typeof j.resumo === "string" &&
      typeof j.analiseTipos === "string" &&
      j.resumo.trim() !== "" &&
      j.analiseTipos.trim() !== ""
    )
      return { ok: true, resumo: j.resumo.trim(), analiseTipos: j.analiseTipos.trim() };
  } catch {
    // cai no código abaixo
  }
  return { ok: false, motivo: "json_invalido" };
}

export async function runMonthlySummaryJob(
  env: Env,
  now: Date,
  maxCalls: number = CHAMADAS_DO_RESUMO,
  deps: DepsDoInsight = {},
): Promise<void> {
  const hoje = todayInSaoPaulo(now);
  const agoraIso = now.toISOString();
  const db: Db = deps.db ?? createDb(env.DB, newMeter());
  const c = db.$client;
  const limite = new Date(now.getTime() - ESPERA_DO_ERRO_MS).toISOString();
  const alvos = (await c.prepare(SQL_ALVOS).bind(hoje, hoje, limite).all<Linha>()).results ?? [];
  if (alvos.length === 0) return;

  let chamadas = 0;
  let chave: LeituraDoSegredo | undefined;
  const cliente = async (): Promise<ClienteDeLote | null> => {
    chave ??= await (deps.getApiKey ?? ((d, e) => readSecret(d, e, "claude_api_key")))(db, env);
    return chave.status === "ok"
      ? (deps.createClient ?? criarCliente)(chave.value, env.ANTHROPIC_BASE_URL)
      : null;
  };

  for (const alvo of alvos) {
    try {
      const { household_id: lar, cycle_key: ciclo } = alvo;
      if (alvo.status === "enviado") {
        const cli = await cliente();
        if (cli === null || alvo.batch_id === null || chamadas + 2 > maxCalls) continue;
        chamadas += 1;
        const lote = await cli.messages.batches.retrieve(alvo.batch_id);
        if (lote.processing_status !== "ended") continue;
        chamadas += 1;
        const id = customIdDoResumo(ciclo);
        let bruto: unknown;
        for await (const linha of await cli.messages.batches.results(alvo.batch_id)) {
          if (linha.custom_id === id) {
            bruto = linha.result;
            break;
          }
        }
        const lido = lerResultado(bruto);
        let motivo: string | null = lido.ok ? null : lido.motivo;
        if (lido.ok) {
          const numeros: unknown = alvo.numbers_json === null ? null : JSON.parse(alvo.numbers_json);
          if (numeros === null) motivo = "sem_numeros";
          else if (!validateNumbers(`${lido.resumo} ${lido.analiseTipos}`, numeros)) motivo = "numero_fora";
          else {
            await c.batch([
              c.prepare(SQL_INSIGHT).bind(
                crypto.randomUUID(),
                lar,
                ciclo,
                hoje,
                lido.resumo,
                JSON.stringify({
                  typesText: lido.analiseTipos,
                  numbers: numeros,
                  model: SUMMARY_MODEL,
                  batchId: alvo.batch_id,
                }),
                alvo.batch_id,
                agoraIso,
                agoraIso,
              ),
              c.prepare(SQL_MARCAR).bind("ok", null, agoraIso, lar, ciclo),
            ]);
            continue;
          }
        }
        await c.prepare(SQL_MARCAR).bind("erro", motivo, agoraIso, lar, ciclo).run();
        continue;
      }

      // Sem linha, ou erro que já pode tentar de novo: enviar. Sem chave ou sem chamadas, nada é lido.
      const cli = await cliente();
      if (cli === null || chamadas >= maxCalls) continue;
      const relatorio = await buildCycleReport(db, lar, ciclo, now);
      if (relatorio === null || (relatorio.totals.incomeCents === 0 && relatorio.totals.spentCents === 0)) {
        await c.prepare(SQL_VAZIO).bind(crypto.randomUUID(), lar, ciclo, agoraIso).run();
        continue;
      }
      const anterior =
        relatorio.prevCycleKey === null ? null : await buildCycleReport(db, lar, relatorio.prevCycleKey, now);
      const membros = await c
        .prepare("SELECT COUNT(*) AS n FROM members WHERE household_id = ?")
        .bind(lar)
        .first<{ n: number }>();
      const numeros = buildSummaryNumbers(relatorio, anterior, membros?.n ?? 1);
      chamadas += 1;
      let lote: { id: string };
      try {
        lote = await cli.messages.batches.create({ requests: [buildBatchRequest(numeros, ciclo)] });
      } catch (erro) {
        console.error("cron resumo-do-mes: criar o lote falhou", erro instanceof Error ? erro.name : "erro");
        // Conta a tentativa: depois de 3 no mesmo ciclo, para (a regra do erro de sempre, com espera de 6 h).
        await c.prepare(SQL_FALHA).bind(crypto.randomUUID(), lar, ciclo, agoraIso).run();
        continue;
      }
      await c
        .prepare(SQL_ENVIAR)
        .bind(crypto.randomUUID(), lar, ciclo, lote.id, JSON.stringify(numeros), agoraIso)
        .run();
    } catch (erro) {
      console.error("cron resumo-do-mes: falhou", erro instanceof Error ? erro.name : "erro");
    }
  }
}
