import { type RespostaDosSaldos, RespostaDosSaldosSchema } from "../../shared/api/saldos";
import { apiFetch } from "../lib/api";

// Saldo em conta (TASK-0225).
export const fetchSaldos = async (): Promise<RespostaDosSaldos> =>
  RespostaDosSaldosSchema.parse(await apiFetch<unknown>("/api/balances"));
