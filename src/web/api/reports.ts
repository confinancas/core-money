import {
  type Gastos,
  GastosSchema,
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

// Gastos do ciclo com filtros (TASK-0217). "atual" é o ciclo mais novo; o filtro vazio não vai na URL.
export async function fetchGastos(
  cycleKey: string,
  filtros: { tipo?: string | null; categoria?: string | null; cartao?: string | null },
): Promise<Gastos> {
  const busca = new URLSearchParams();
  for (const [chave, valor] of Object.entries(filtros)) if (valor) busca.set(chave, valor);
  const consulta = busca.toString();
  return GastosSchema.parse(
    await apiFetch<unknown>(`/api/reports/${cycleKey}/gastos${consulta ? `?${consulta}` : ""}`),
  );
}
