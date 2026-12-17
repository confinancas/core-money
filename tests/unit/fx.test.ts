import { describe, expect, it } from "vitest";
import { buildPtaxUrl, parsePtaxResponse } from "../../src/worker/income/fx-puro";

// Cotação de referência (TASK-0902 e TASK-0221): o endereço e a leitura da resposta da BrasilAPI. Os exemplos têm a forma
// que a API devolve. Nenhum teste fala com ela.

const boletim = (tipo: string, venda: unknown, hora: unknown = "2026-10-30 13:04:18.706") => ({
  paridade_compra: 1,
  paridade_venda: 1,
  cotacao_compra: 5.4,
  cotacao_venda: venda,
  data_hora_cotacao: hora,
  tipo_boletim: tipo,
});
const resposta = (...cotacoes: unknown[]) => ({ cotacoes, moeda: "USD", data: "2026-10-30" });
const fechamento = (venda: unknown, hora?: unknown) => resposta(boletim("FECHAMENTO PTAX", venda, hora));

describe("buildPtaxUrl", () => {
  it("pede o dólar do dia, só com a data", () => {
    expect(buildPtaxUrl("2026-10-05")).toBe("https://brasilapi.com.br/api/cambio/v1/cotacao/USD/2026-10-05");
  });
});

describe("parsePtaxResponse", () => {
  it("lê a venda do fechamento, em rateE4 (× 10.000), e não a dos outros boletins", () => {
    const dia = resposta(
      boletim("ABERTURA", 5.5, "2026-10-30 10:08:33.12"),
      boletim("FECHAMENTO PTAX", 5.4212),
      boletim("INTERMEDIÁRIO", 5.6),
    );
    expect(parsePtaxResponse(dia, "2026-10-30")).toEqual({ date: "2026-10-30", rateE4: 54212 });
  });

  it("domingo 01/11 recebe o fechamento de sexta 30/10, com a data de sexta", () => {
    expect(parsePtaxResponse(fechamento(5.4212), "2026-11-01")).toEqual({
      date: "2026-10-30",
      rateE4: 54212,
    });
  });

  it("um fechamento depois do dia pedido, ou mais de 7 dias antes, não serve", () => {
    expect(parsePtaxResponse(fechamento(5.4212), "2026-10-29")).toBeNull();
    expect(parsePtaxResponse(fechamento(5.4212), "2026-11-06")).not.toBeNull();
    expect(parsePtaxResponse(fechamento(5.4212), "2026-11-07")).toBeNull();
  });

  it("sem o boletim de fechamento, não há cotação", () => {
    expect(parsePtaxResponse(resposta(), "2026-10-30")).toBeNull();
    expect(parsePtaxResponse(resposta(boletim("ABERTURA", 5.5)), "2026-10-30")).toBeNull();
  });

  it("recusa o que não tem a forma: nada é gravado", () => {
    const recusados = [
      null,
      "texto",
      {},
      { cotacoes: "x" },
      { cotacoes: [null] },
      { message: "Datas futuras não são permitidas", type: "future_date_error" },
      fechamento(0),
      fechamento(-1),
      fechamento("5.4"),
      fechamento(Number.POSITIVE_INFINITY),
      // Positiva, mas que arredonda para zero em rateE4: também não é cotação.
      fechamento(0.00004),
      fechamento(5.4, null),
      fechamento(5.4, "ontem"),
    ];
    for (const corpo of recusados) expect(parsePtaxResponse(corpo, "2026-10-30")).toBeNull();
  });
});
