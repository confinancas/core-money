import { type RespostaDoInicio, RespostaDoInicioSchema } from "../../shared/api/home";
import type { CycleSummary } from "../../shared/cycle-summary";
import { apiFetch } from "../lib/api";
import { fetchQueue, type RespostaDaFila } from "./categorization";

// Início (TASK-0401): as três leituras em paralelo. A de /api/home é conferida com o schema compartilhado.
export type DadosDoInicio = { summary: CycleSummary; home: RespostaDoInicio; queue: RespostaDaFila };

export async function fetchInicio(): Promise<DadosDoInicio> {
  const [summary, home, queue] = await Promise.all([
    apiFetch<CycleSummary>("/api/cycle/summary"),
    apiFetch<unknown>("/api/home").then((corpo) => RespostaDoInicioSchema.parse(corpo)),
    fetchQueue("todos"),
  ]);
  return { summary, home, queue };
}
