// Despachante do cron (TASK-0303, com as tarefas da importação (TASK-0204), a cotação do dólar (TASK-0902) e a
// sincronização diária (TASK-0205)). Um Cron Trigger só, a cada 5 minutos (plano gratuito). As tarefas leves rodam em toda
// execução. As pesadas: uma por execução, porque a CPU não se mede dentro do Worker. Quem não tem trabalho cede a vez à
// seguinte (TASK-0205, N10); o ponto de partida gira a cada execução do cron (um passo de cinco minutos).
import { runCategorizationSlice } from "../categorization/cron";
import { ensureCycleSnapshot } from "../cycle/snapshot";
import type { Db } from "../db/client";
import { createDb } from "../db/client";
import { newMeter } from "../db/metered-d1";
import type { Env } from "../env";
import { fillPendingFxRates } from "../income/fx";
import { runDailyInsight } from "../insights/daily";
import { CHAMADAS_DOS_GERADORES, runNotificationGenerators } from "../notifications/run";
import { sendPendingPushes } from "../push/send-pending";
import { runMonthlySummaryJob } from "../reports/ai-summary/job";
import { agendarSincronizacao } from "../sync/daily";
import { atribuirCiclos, retomarImportacoes } from "./tarefas";

// Chamadas ao D1 e ao serviço de push que a tarefa pode gastar por execução: cobre um lar inteiro (1 lista, 1 leitura,
// até 10 aparelhos, 1 escrita = 13). Soma dos tetos das tarefas leves com teto próprio: 15 (geradores) + 6 (insight) +
// 4 (resumo do mês) + 14 (push) = 39 chamadas, mais as poucas da retomada, da cotação, da fotografia e da sincronização.
export const CHAMADAS_DO_PUSH = 14;

export type TarefaDoCron = {
  nome: string;
  pesada: boolean;
  // A pesada devolve true quando trabalhou (encerra a rodada das pesadas). As leves ignoram o retorno.
  executar: (env: Env, agora: Date, db?: Db) => Promise<unknown>;
};

// Ordem de prioridade: as leves antes (retomada da importação, atribuição de ciclos, cotação do dólar, agendamento da
// sincronização diária) e a categorização, a única pesada.
export const TAREFAS_DO_CRON: readonly TarefaDoCron[] = [
  retomarImportacoes,
  atribuirCiclos,
  {
    // Leve (TASK-0902): busca a cotação do dólar pendente, no máximo 2 chamadas ao Banco Central por execução.
    nome: "cotacao-dolar",
    pesada: false,
    executar: (env, agora, db) =>
      fillPendingFxRates(env, { now: agora, fetch: (...args) => globalThis.fetch(...args), db }),
  },
  {
    // Leve (TASK-0803): a fotografia do ciclo de cada lar, depois da cotação (a renda do dia já entrou).
    nome: "fotografia-do-ciclo",
    pesada: false,
    async executar(env, agora, db) {
      const banco = db ?? createDb(env.DB, newMeter());
      const lares = await banco.$client.prepare("SELECT id FROM households").all<{ id: string }>();
      for (const lar of lares.results ?? []) {
        try {
          await ensureCycleSnapshot(banco, lar.id, agora);
        } catch (erro) {
          // Um lar com problema não deixa os outros sem fotografia. Só o nome do erro vai para o log.
          console.error("cron fotografia-do-ciclo: falhou", erro instanceof Error ? erro.name : "erro");
        }
      }
    },
  },
  agendarSincronizacao,
  {
    // Leve (TASK-0702): os geradores de notificação, depois da sincronização. Fora dos três horários, não lê nada.
    nome: "notificacoes",
    pesada: false,
    executar: (env, agora, db) => runNotificationGenerators(env, agora, CHAMADAS_DOS_GERADORES, db),
  },
  {
    // Leve (TASK-0703): o Insight do dia, um passo da máquina de estados por lar; até 6 chamadas à Anthropic.
    nome: "insight-do-dia",
    pesada: false,
    executar: (env, agora, db) => runDailyInsight(env, agora, 6, { db }),
  },
  {
    // Leve (TASK-0704): o push das notificações novas, depois do Insight do dia. Sem VAPID, não faz nada.
    nome: "push",
    pesada: false,
    executar: (env, agora, db) => sendPendingPushes(env, agora, CHAMADAS_DO_PUSH, db),
  },
  {
    // Leve (TASK-1002): o resumo do mês pela IA, um passo por lar com ciclo fechado; até 4 chamadas à Anthropic.
    nome: "resumo-do-mes",
    pesada: false,
    executar: (env, agora, db) => runMonthlySummaryJob(env, agora, 4, { db }),
  },
  {
    nome: "categorizacao",
    pesada: true,
    async executar(env, agora, db) {
      const resultado = await runCategorizationSlice(env, { now: () => agora, db });
      return resultado.lotes > 0;
    },
  },
];

// Passo do giro das pesadas: um passo de cinco minutos, o intervalo do cron.
export const PASSO_DO_CRON_MS = 5 * 60 * 1000;

// db: o do embrulho de medição de uso (meteredScheduled, TASK-0109); sem ele, cada tarefa mede por conta própria.
export async function despachar(
  env: Env,
  agora: Date,
  db?: Db,
  tarefas: readonly TarefaDoCron[] = TAREFAS_DO_CRON,
): Promise<void> {
  for (const tarefa of tarefas.filter((t) => !t.pesada)) {
    await executarSeguro(tarefa, env, agora, db);
  }
  const pesadas = tarefas.filter((t) => t.pesada);
  if (pesadas.length === 0) return;
  const inicio = Math.floor(agora.getTime() / PASSO_DO_CRON_MS) % pesadas.length;
  for (let k = 0; k < pesadas.length; k++) {
    const tarefa = pesadas[(inicio + k) % pesadas.length];
    if (tarefa === undefined) break;
    try {
      const trabalhou = await tarefa.executar(env, agora, db);
      if (trabalhou === true) break;
    } catch (erro) {
      // Só o nome do erro: a mensagem pode trazer pedaços de dado. A CPU da pesada que falhou já foi gasta: para aqui.
      console.error(`cron ${tarefa.nome}: falhou`, erro instanceof Error ? erro.name : "erro");
      break;
    }
  }
}

async function executarSeguro(tarefa: TarefaDoCron, env: Env, agora: Date, db?: Db): Promise<void> {
  try {
    await tarefa.executar(env, agora, db);
  } catch (erro) {
    console.error(`cron ${tarefa.nome}: falhou`, erro instanceof Error ? erro.name : "erro");
  }
}
