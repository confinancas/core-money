// Texto do Insight do dia (TASK-0703): a IA escreve com marcadores, o código troca pelos valores. Qualquer desvio
// (algarismo, markdown, chave fora da lista, texto longo) descarta o texto da IA e vale o texto de reserva do código.
import type { DadosDoInsight } from "./data";

const MARCADOR = /\{([a-z0-9_]+)\}/g;
const LIMITE_DO_TEXTO = 300;
const LIMITE_DO_CORPO = 140;

function trocar(texto: string, chaves: Record<string, string>): string {
  return texto.replace(MARCADOR, (_, nome: string) => chaves[nome] ?? "");
}

// null quando a saída é rejeitada. O algarismo é conferido fora dos marcadores (as chaves cat1_* têm dígito).
export function renderInsight(rawJson: string, data: DadosDoInsight): string | null {
  let texto: unknown;
  try {
    texto = (JSON.parse(rawJson) as { texto?: unknown }).texto;
  } catch {
    return null;
  }
  if (typeof texto !== "string" || texto.trim() === "" || texto.length > LIMITE_DO_TEXTO) return null;
  const semMarcadores = texto.replace(MARCADOR, "");
  if (/[\d*#{}]/.test(semMarcadores)) return null;
  for (const [, nome] of texto.matchAll(MARCADOR)) {
    if (nome === undefined || !Object.hasOwn(data.chaves, nome)) return null;
  }
  return trocar(texto.trim(), data.chaves);
}

const RESERVA_COM_ALERTA =
  "O gasto do ciclo está {ritmo_pct} {ritmo_sentido} do ciclo anterior no mesmo dia: {gasto_ciclo} até agora. Hoje dá para gastar {pode_gastar_hoje}.";
const RESERVA_SEM_ALERTA =
  "{gasto_ciclo} gastos no ciclo até agora, {pct_limite} do limite. Hoje dá para gastar {pode_gastar_hoje}.";

export function templateInsight(data: DadosDoInsight): string {
  return trocar(data.alerta ? RESERVA_COM_ALERTA : RESERVA_SEM_ALERTA, data.chaves);
}

type ResultadoDoLote = {
  type?: unknown;
  message?: { stop_reason?: unknown; content?: unknown };
};

// O JSON do bloco de texto, só de um resultado `succeeded` com stop_reason `end_turn`; senão null (reserva).
export function textoDoResultado(resultado: ResultadoDoLote | undefined): string | null {
  if (resultado?.type !== "succeeded" || resultado.message?.stop_reason !== "end_turn") return null;
  const blocos = resultado.message.content;
  if (!Array.isArray(blocos)) return null;
  const bloco = blocos.find((b: { type?: unknown }) => b?.type === "text") as { text?: unknown } | undefined;
  return typeof bloco?.text === "string" ? bloco.text : null;
}

// Corpo da notificação: até 140 caracteres, cortado na última palavra, com reticências.
export function corpoDaNotificacao(texto: string): string {
  if (texto.length <= LIMITE_DO_CORPO) return texto;
  const corte = texto.slice(0, LIMITE_DO_CORPO);
  const espaco = corte.lastIndexOf(" ");
  return `${(espaco > 0 ? corte.slice(0, espaco) : corte).replace(/[\s,;:.-]+$/, "")}…`;
}
