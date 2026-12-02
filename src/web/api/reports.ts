import {
  type PixDoMes,
  PixDoMesSchema,
  type RelatorioDoCiclo,
  RelatorioDoCicloSchema,
} from "../../shared/api/reports";
import { apiFetch } from "../lib/api";

// Relatório mensal (TASK-1001). Sem chave, o último ciclo fechado.
export const fetchRelatorio = async (cycleKey?: string): Promise<RelatorioDoCiclo> =>
  RelatorioDoCicloSchema.parse(await apiFetch<unknown>(`/api/reports/${cycleKey ?? "latest"}`));

// Pix do mês (TASK-1003). Sem chave, o último ciclo fechado.
export const fetchPixDoMes = async (cycleKey?: string): Promise<PixDoMes> =>
  PixDoMesSchema.parse(await apiFetch<unknown>(`/api/reports/${cycleKey ?? "latest"}/pix`));
