// Insight do dia (TASK-0703): uma execução do cron anda um passo da máquina de estados de cada lar. Os números vêm do
// código; a IA (Batch API, metade do preço) só escreve o texto com marcadores. Falhou algo, vale o texto de reserva.
// maxCalls limita as chamadas à Anthropic por execução. Nada de texto, valor ou chave em log.
import Anthropic from "@anthropic-ai/sdk";
import { saoPauloHour, todayInSaoPaulo } from "../../shared/sao-paulo-date";
import { SPENT_IN_LIMIT_SQL } from "../cycle/predicates";
import { CycleNotFoundError, getCycleSummary } from "../cycle/summary";
import { createDb, type Db } from "../db/client";
import { newMeter } from "../db/metered-d1";
import type { Env } from "../env";
import { notificationInsertStatements } from "../notifications/insert";
import { type LeituraDoSegredo, readSecret } from "../security/secrets";
import { buildInsightData, type DadosDoInsight } from "./data";
import { buildBatchRequest, customIdDoInsight } from "./prompt";
import { corpoDaNotificacao, renderInsight, templateInsight, textoDoResultado } from "./text";

export const CHAMADAS_POR_EXECUCAO = 6;
const HORA_DE_CRIAR = 7;
const HORA_DE_AVISAR = 8;
const HORA_DO_PRAZO = 9;
const HORA_DE_PARAR = 22;
const LARES_POR_EXECUCAO = 20;
const TEMPO_LIMITE_MS = 30_000;

// Só o que o insight usa do cliente: o teste injeta um falso com esta forma.
export type ClienteDeLote = {
  messages: {
    batches: {
      create(params: unknown): Promise<{ id: string }>;
      retrieve(id: string): Promise<{ processing_status: string }>;
      results(id: string): Promise<AsyncIterable<{ custom_id: string; result: unknown }>>;
      cancel(id: string): Promise<unknown>;
    };
  };
};

export type DepsDoInsight = {
  db?: Db;
  createClient?: (apiKey: string, baseURL?: string) => ClienteDeLote;
  getApiKey?: (db: Db, env: Env) => Promise<LeituraDoSegredo>;
};

export const criarCliente = (apiKey: string, baseURL?: string): ClienteDeLote =>
  new Anthropic({ apiKey, baseURL, maxRetries: 0, timeout: TEMPO_LIMITE_MS }) as unknown as ClienteDeLote;

type Linha = {
  household_id: string;
  insight_id: string | null;
  status: string | null;
  batch_id: string | null;
  text: string | null;
  data_json: string | null;
  alert: number | null;
};

// Lares sem insight de hoje ou com insight ainda sem aviso. Com tudo avisado, devolve zero linhas.
const SQL_LARES = `SELECT h.id AS household_id, i.id AS insight_id, i.status AS status, i.batch_id AS batch_id,
    i.text AS text, i.data_json AS data_json, i.alert AS alert
  FROM households AS h
  LEFT JOIN insights AS i ON i.household_id = h.id AND i.kind = 'dia' AND i.local_date = ?
  WHERE i.id IS NULL OR i.notified_at IS NULL
  LIMIT ${LARES_POR_EXECUCAO}`;

// As 3 categorias (mãe e filhas somadas) com mais gasto no ciclo, no predicado do anel: ocultos ficam fora.
const SQL_TOP_CATEGORIAS = `SELECT p.name AS name, -SUM(t.amount_cents) AS spent
  FROM transactions AS t
  JOIN categories AS cat ON cat.id = t.category_id AND cat.household_id = t.household_id
  JOIN categories AS p ON p.id = COALESCE(cat.parent_id, cat.id) AND p.household_id = t.household_id
  WHERE t.household_id = ? AND t.cycle_key = ? AND ${SPENT_IN_LIMIT_SQL}
  GROUP BY p.id HAVING spent > 0 ORDER BY spent DESC, p.name LIMIT 3`;

const SQL_MEMBROS = "SELECT COUNT(*) AS n FROM members WHERE household_id = ?";

const SQL_GRAVAR = `INSERT INTO insights (id, household_id, kind, cycle_key, local_date, text, data_json, status,
    batch_id, alert, created_at, updated_at)
  VALUES (?, ?, 'dia', ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT (household_id, kind, local_date) DO NOTHING`;

type Dados = { cycleKey: string; data: DadosDoInsight };

async function montarDados(db: Db, householdId: string, now: Date): Promise<Dados | null> {
  let resumo: Awaited<ReturnType<typeof getCycleSummary>>;
  try {
    resumo = await getCycleSummary(db, householdId, { now });
  } catch (erro) {
    if (erro instanceof CycleNotFoundError) return null;
    throw erro;
  }
  const c = db.$client;
  const [categorias, membros] = await c.batch([
    c.prepare(SQL_TOP_CATEGORIAS).bind(householdId, resumo.cycle.key),
    c.prepare(SQL_MEMBROS).bind(householdId),
  ]);
  const top = ((categorias?.results ?? []) as { name: string; spent: number }[]).map((r) => ({
    name: r.name,
    spentCents: r.spent,
  }));
  const n = ((membros?.results ?? [])[0] as { n: number } | undefined)?.n ?? 1;
  const data = buildInsightData(resumo, top, n);
  return data === null ? null : { cycleKey: resumo.cycle.key, data };
}

type Final = { texto: string; status: "pronto" | "modelo" };

export async function runDailyInsight(
  env: Env,
  now: Date,
  maxCalls: number = CHAMADAS_POR_EXECUCAO,
  deps: DepsDoInsight = {},
): Promise<void> {
  const hora = saoPauloHour(now);
  if (hora < HORA_DE_CRIAR || hora >= HORA_DE_PARAR) return;
  const hoje = todayInSaoPaulo(now);
  const agoraIso = now.toISOString();
  const db = deps.db ?? createDb(env.DB, newMeter());
  const c = db.$client;

  const lares = ((await c.prepare(SQL_LARES).bind(hoje).all<Linha>()).results ?? []) as Linha[];
  if (lares.length === 0) return;

  let chamadas = 0;
  let chave: LeituraDoSegredo | undefined;
  const cliente = async (): Promise<ClienteDeLote | null> => {
    chave ??= await (deps.getApiKey ?? ((d, e) => readSecret(d, e, "claude_api_key")))(db, env);
    return chave.status === "ok"
      ? (deps.createClient ?? criarCliente)(chave.value, env.ANTHROPIC_BASE_URL)
      : null;
  };

  for (const lar of lares) {
    try {
      let texto = lar.text;
      let alerta = lar.alert === 1;

      if (lar.insight_id === null) {
        const dados = await montarDados(db, lar.household_id, now);
        if (dados === null) continue;
        const { data, cycleKey } = dados;
        alerta = data.alerta;
        const gravar = (t: string | null, status: string, lote: string | null) =>
          c
            .prepare(SQL_GRAVAR)
            .bind(
              crypto.randomUUID(),
              lar.household_id,
              cycleKey,
              hoje,
              t,
              JSON.stringify(data),
              status,
              lote,
              alerta ? 1 : 0,
              agoraIso,
              agoraIso,
            )
            .run();
        // Depois das 09:00, ou sem chave do Claude, não há lote: direto o texto de reserva.
        const cli = hora >= HORA_DO_PRAZO ? null : await cliente();
        if (cli === null) {
          texto = templateInsight(data);
          await gravar(texto, "modelo", null);
        } else {
          if (chamadas >= maxCalls) break;
          chamadas += 1;
          let lote: { id: string };
          try {
            lote = await cli.messages.batches.create({
              requests: [buildBatchRequest(data, customIdDoInsight(lar.household_id, hoje))],
            });
          } catch (erro) {
            // Não grava: a execução seguinte tenta de novo; às 09:00 sem lote, grava o texto de reserva.
            console.error(
              "cron insight-do-dia: criar o lote falhou",
              erro instanceof Error ? erro.name : "erro",
            );
            continue;
          }
          await gravar(null, "pendente", lote.id);
          continue;
        }
      } else if (lar.status === "pendente") {
        const data = lar.data_json === null ? null : (JSON.parse(lar.data_json) as DadosDoInsight);
        if (data === null) continue;
        const cli = await cliente();
        let final: Final | null = null;
        if (cli !== null && lar.batch_id !== null) {
          if (chamadas >= maxCalls) break;
          chamadas += 1;
          try {
            const lote = await cli.messages.batches.retrieve(lar.batch_id);
            if (lote.processing_status === "ended") {
              if (chamadas >= maxCalls) break;
              chamadas += 1;
              const alvo = customIdDoInsight(lar.household_id, hoje);
              let bruto: string | null = null;
              for await (const linha of await cli.messages.batches.results(lar.batch_id)) {
                if (linha.custom_id === alvo) {
                  bruto = textoDoResultado(linha.result as Parameters<typeof textoDoResultado>[0]);
                  break;
                }
              }
              const renderizado = bruto === null ? null : renderInsight(bruto, data);
              final =
                renderizado === null
                  ? { texto: templateInsight(data), status: "modelo" }
                  : { texto: renderizado, status: "pronto" };
            } else if (hora >= HORA_DO_PRAZO && chamadas < maxCalls) {
              chamadas += 1;
              await cli.messages.batches.cancel(lar.batch_id).catch(() => undefined);
            }
          } catch (erro) {
            console.error(
              "cron insight-do-dia: ler o lote falhou",
              erro instanceof Error ? erro.name : "erro",
            );
          }
        }
        if (final === null && hora >= HORA_DO_PRAZO)
          final = { texto: templateInsight(data), status: "modelo" };
        if (final === null) continue;
        await c
          .prepare(
            "UPDATE insights SET text = ?, status = ?, updated_at = ? WHERE id = ? AND status = 'pendente'",
          )
          .bind(final.texto, final.status, agoraIso, lar.insight_id)
          .run();
        texto = final.texto;
      }

      if (texto !== null && hora >= HORA_DE_AVISAR) {
        await avisar(db, lar.household_id, hoje, texto, alerta, agoraIso);
      }
    } catch (erro) {
      console.error("cron insight-do-dia: falhou", erro instanceof Error ? erro.name : "erro");
    }
  }
}

// Marca o aviso e, com a preferência ligada (sem linha = ligado), cria a notificação, tudo num db.batch(). O dedupe_key
// mantém uma notificação só mesmo com o cron repetido.
async function avisar(
  db: Db,
  householdId: string,
  hoje: string,
  texto: string,
  alerta: boolean,
  agoraIso: string,
): Promise<void> {
  const c = db.$client;
  const pref = await c
    .prepare("SELECT enabled FROM notification_prefs WHERE household_id = ? AND kind = 'insight'")
    .bind(householdId)
    .first<{ enabled: number }>();
  const marcar = c
    .prepare(
      "UPDATE insights SET notified_at = ? WHERE household_id = ? AND kind = 'dia' AND local_date = ? AND notified_at IS NULL",
    )
    .bind(agoraIso, householdId, hoje);
  const notificacao =
    pref?.enabled === 0
      ? []
      : notificationInsertStatements(db, [
          {
            householdId,
            kind: "insight",
            title: alerta ? "Insight do dia: o ritmo subiu" : "Insight do dia",
            body: corpoDaNotificacao(texto),
            link: "/inicio",
            dedupeKey: `insight:${hoje}`,
            createdAt: agoraIso,
          },
        ]);
  await c.batch([marcar, ...notificacao]);
}
