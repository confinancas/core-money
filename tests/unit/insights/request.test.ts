import { describe, expect, it } from "vitest";
import { buildBatchRequest, customIdDoInsight, INSIGHT_SYSTEM } from "../../../src/worker/insights/prompt";

describe("buildBatchRequest", () => {
  const id = customIdDoInsight("12345678-1234-1234-1234-123456789012", "2026-11-10");
  const r = buildBatchRequest({ alerta: true, pessoas: 2, chaves: { gasto_ciclo: "6.410,00" } }, id);

  it("parâmetros exatos, sem fallbacks, temperature e budget_tokens", () => {
    expect(r.params).toEqual({
      model: "claude-opus-5-5",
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
          content: JSON.stringify({ chaves: { gasto_ciclo: "6.410,00" }, alerta: true, pessoas: 2 }),
        },
      ],
    });
    const texto = JSON.stringify(r);
    for (const proibido of ["fallbacks", "temperature", "budget_tokens"])
      expect(texto).not.toContain(proibido);
  });

  it("custom_id com até 64 caracteres", () => {
    expect(r.custom_id).toBe(id);
    expect(id.length).toBeLessThanOrEqual(64);
  });
});
