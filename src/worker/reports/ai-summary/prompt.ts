// Pedido do resumo do mês à Batch API (TASK-1002). Sem `fallbacks` (a Batch API recusa), sem temperature/top_p/top_k e
// sem thinking explícito. O modelo fica numa constante só.
import type { NumerosDoResumo } from "./numbers";

export const SUMMARY_MODEL = "claude-opus-5-5";

export const SYSTEM_PROMPT =
  "Você escreve o resumo mensal do app de finanças de um lar, em português do Brasil, a partir dos números de `dados`. " +
  "Fale com 'vocês' quando pessoas for 2 e com 'você' quando for 1. Use somente os números de `dados`, copiados exatamente como estão: dinheiro como '1.234,56' (sem 'R$'), percentuais como '31%' e pontos como '6 pontos'. Não faça contas novas, não invente valores e não faça previsões. " +
  "Use `resultado` para dizer se o lar economizou ou gastou a mais: com 'gastou a mais', não diga que economizou nem que guardou, e `economizou` é o quanto faltou; em Investimentos, `resultado` 'faltou' quer dizer que nada sobrou. " +
  "Devolva dois textos. `resumo`: até 3 frases e 300 caracteres, dizendo quanto foi guardado, a comparação com o ciclo anterior (quando houver) e as maiores variações de categoria. " +
  "`analiseTipos`: até 4 frases e 450 caracteres, dizendo quais tipos de gasto ficaram acima e abaixo do plano; se o custo fixo ficou acima do plano, diga que isso se resolve revendo o plano ou cortando algo recorrente; diga que o que sobrou foi para Investimentos e, quando houver `ficouEmDolar`, cite esse valor. " +
  "Tom direto e gentil. Não recomende produto financeiro. Sem markdown, listas ou emojis.";

export const customIdDoResumo = (cycleKey: string): string => `mes-${cycleKey}`;

export function buildBatchRequest(numbers: NumerosDoResumo, cycleKey: string, model: string = SUMMARY_MODEL) {
  return {
    custom_id: customIdDoResumo(cycleKey),
    params: {
      model,
      max_tokens: 8000,
      output_config: {
        effort: "medium",
        format: {
          type: "json_schema",
          schema: {
            type: "object",
            additionalProperties: false,
            required: ["resumo", "analiseTipos"],
            properties: { resumo: { type: "string" }, analiseTipos: { type: "string" } },
          },
        },
      },
      system: SYSTEM_PROMPT,
      messages: [{ role: "user", content: JSON.stringify({ dados: numbers }) }],
    },
  };
}
