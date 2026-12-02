import { type RelatorioDoCiclo, RelatorioDoCicloSchema } from "../../shared/api/reports";
import { apiFetch } from "../lib/api";

// Relatório mensal (TASK-1001). Sem chave, o último ciclo fechado.
export const fetchRelatorio = async (cycleKey?: string): Promise<RelatorioDoCiclo> =>
  RelatorioDoCicloSchema.parse(await apiFetch<unknown>(`/api/reports/${cycleKey ?? "latest"}`));
