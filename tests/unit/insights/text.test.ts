import { describe, expect, it } from "vitest";
import type { DadosDoInsight } from "../../../src/worker/insights/data";
import {
  corpoDaNotificacao,
  renderInsight,
  templateInsight,
  textoDoResultado,
} from "../../../src/worker/insights/text";

const dados = (alerta = false): DadosDoInsight => ({
  alerta,
  pessoas: 2,
  chaves: {
    gasto_ciclo: "6.410,00",
    pct_limite: "64%",
    pode_gastar_hoje: "200,00",
    ritmo_pct: "28%",
    ritmo_sentido: "acima",
    cat1_nome: "Mercado",
  },
});
const json = (texto: string) => JSON.stringify({ texto });

describe("renderInsight", () => {
  it("troca os marcadores pelos valores, inclusive chaves com dígito", () => {
    expect(renderInsight(json("Vocês gastaram {gasto_ciclo}, mais em {cat1_nome}."), dados())).toBe(
      "Vocês gastaram 6.410,00, mais em Mercado.",
    );
  });

  it.each([
    ["algarismo", "Vocês gastaram 6.410 até agora."],
    ["asterisco", "**Atenção** {gasto_ciclo}"],
    ["cerquilha", "# {gasto_ciclo}"],
    ["chave desconhecida", "Gasto {gasto_total}."],
    ["chave solta", "Gasto {gasto_ciclo."],
    ["texto longo", `${"a ".repeat(151)}{gasto_ciclo}`],
    ["vazio", "  "],
  ])("rejeita %s", (_, texto) => {
    expect(renderInsight(json(texto), dados())).toBeNull();
  });

  it("rejeita JSON inválido ou sem texto", () => {
    expect(renderInsight("não é json", dados())).toBeNull();
    expect(renderInsight(JSON.stringify({ outro: "x" }), dados())).toBeNull();
  });
});

describe("templateInsight", () => {
  it("com alerta fala do ritmo; sem alerta, do limite", () => {
    expect(templateInsight(dados(true))).toBe(
      "O gasto do ciclo está 28% acima do ciclo anterior no mesmo dia: 6.410,00 até agora. Hoje dá para gastar 200,00.",
    );
    expect(templateInsight(dados(false))).toBe(
      "6.410,00 gastos no ciclo até agora, 64% do limite. Hoje dá para gastar 200,00.",
    );
  });
});

describe("textoDoResultado", () => {
  const ok = {
    type: "succeeded",
    message: { stop_reason: "end_turn", content: [{ type: "text", text: "{}" }] },
  };
  it("só succeeded com end_turn", () => {
    expect(textoDoResultado(ok)).toBe("{}");
    expect(textoDoResultado({ ...ok, message: { ...ok.message, stop_reason: "max_tokens" } })).toBeNull();
    expect(textoDoResultado({ ...ok, message: { ...ok.message, stop_reason: "refusal" } })).toBeNull();
    for (const type of ["errored", "expired", "canceled"]) expect(textoDoResultado({ type })).toBeNull();
    expect(textoDoResultado(undefined)).toBeNull();
  });
});

describe("corpoDaNotificacao", () => {
  it("texto curto fica igual; longo corta na última palavra com reticências", () => {
    expect(corpoDaNotificacao("curto")).toBe("curto");
    const corpo = corpoDaNotificacao("palavra ".repeat(30).trim());
    expect(corpo.length).toBeLessThanOrEqual(141);
    expect(corpo.endsWith("palavra…")).toBe(true);
  });
});
