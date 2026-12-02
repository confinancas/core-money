// Pedido do Insight do dia à Batch API (TASK-0703). Sem `fallbacks` (a Batch API recusa), sem temperature e sem budget_tokens.
import type { DadosDoInsight } from "./data";

export const INSIGHT_MODEL = "claude-opus-5-5";

export const INSIGHT_SYSTEM =
  "Você escreve o Insight do dia do app de finanças do casal: até duas frases curtas, em português do Brasil, sobre como está o ciclo financeiro do lar hoje, para um cartão do Início e uma notificação. Regras: texto corrido, sem markdown e sem emojis. Não escreva nenhum algarismo: todo valor, percentual, dia, mês ou nome de categoria entra por uma das chaves recebidas, escrita entre chaves, por exemplo {gasto_ciclo}. Use só chaves da lista. Se alerta for true, a primeira frase fala do ritmo do gasto em relação ao ciclo anterior. Com pessoas igual a 2, fale com 'vocês'; com 1, com 'você'. Tom calmo e prático. No máximo 240 caracteres.";

export const customIdDoInsight = (householdId: string, localDate: string): string =>
  `insight-${householdId}-${localDate}`;

export function buildBatchRequest(data: DadosDoInsight, customId: string) {
  return {
    custom_id: customId,
    params: {
      model: INSIGHT_MODEL,
      max_tokens: 4000,
      output_config: {
        effort: "low",
        format: {
          type: "json_schema",
          schema: {
            type: "object",
            properties: { texto: { type: "string" } },
            required: ["texto"],
            additionalProperties: false,
          },
        },
      },
      system: INSIGHT_SYSTEM,
      messages: [
        {
          role: "user",
          content: JSON.stringify({ chaves: data.chaves, alerta: data.alerta, pessoas: data.pessoas }),
        },
      ],
    },
  };
}
