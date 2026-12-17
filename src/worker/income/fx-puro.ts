// Funções puras da cotação de referência (TASK-0902): endereço e leitura da resposta. Sem tipos do Worker (o tsconfig de
// unidade não tem D1Database); o cron e o acesso ao D1 ficam em fx.ts.
import { addDays, isYmd } from "../../shared/cycle";

// A PTAX do Banco Central, lida pela BrasilAPI (TASK-0221): as APIs do próprio Banco Central respondem 403 a toda chamada
// que sai da rede da Cloudflare, onde o Worker roda.
const PTAX = "https://brasilapi.com.br/api/cambio/v1/cotacao/USD";
export const LIMITE_DE_BUSCAS = 2;
export const TIMEOUT_MS = 10_000;
const JANELA_DE_DIAS = 7;
// O ciclo de hoje e os 12 que a média do limite olha (TASK-0219), com folga para um ciclo de transição mais longo. O
// recasamento pelo extrato usa a mesma janela: todo recebimento em dólar que ele cria ganha a cotação.
export const HORIZONTE_DE_DIAS = 430;

export const buildPtaxUrl = (dia: string): string => `${PTAX}/${dia}`;

export type CotacaoDoDia = { date: string; rateE4: number };

// O boletim de fechamento (venda) do dia de referência. Em fim de semana e feriado, a API devolve o do último dia útil,
// que serve se estiver nos 7 dias anteriores. Qualquer coisa fora da forma é recusada: nada é gravado.
export function parsePtaxResponse(json: unknown, referencia: string): CotacaoDoDia | null {
  const boletins = (json as { cotacoes?: unknown } | null)?.cotacoes;
  if (!Array.isArray(boletins)) return null;
  const fechamento = boletins.find((boletim) => boletim?.tipo_boletim === "FECHAMENTO PTAX");
  const venda: unknown = fechamento?.cotacao_venda;
  const hora: unknown = fechamento?.data_hora_cotacao;
  if (typeof venda !== "number" || typeof hora !== "string") return null;

  const rateE4 = Math.round(venda * 10_000);
  if (!Number.isSafeInteger(rateE4) || rateE4 <= 0) return null;
  const date = hora.slice(0, 10);
  if (!isYmd(date) || date > referencia || date < addDays(referencia, -JANELA_DE_DIAS)) return null;
  return { date, rateE4 };
}
