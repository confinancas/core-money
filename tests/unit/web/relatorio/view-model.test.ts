import { describe, expect, it } from "vitest";
import {
  COR_AVISO,
  COR_BOA,
  COR_CINZA,
  COR_PERDA,
  detalheDoPix,
  diferencaDasContas,
  diferencaDoTipo,
  larguraEmPct,
  periodoDoCiclo,
  posicaoDaBarra,
  rotuloDaFilha,
  textoDoPlano,
  textoParaRevisar,
  tituloDoMes,
  totaisDoModelo,
  variacaoContraOAnterior,
} from "../../../../src/web/screens/relatorio/view-model";

describe("view-model do relatório", () => {
  it("cenário 1: linhas e cores da diferença por tipo", () => {
    expect(textoDoPlano(35, 39)).toBe("Plano 35% · realizado 39%");
    expect(diferencaDoTipo("fixos", 39, 35)).toEqual({ texto: "▲ 4 pts", cor: COR_AVISO, negrito: true });
    expect(diferencaDoTipo("conforto", 5, 5)).toEqual({ texto: "no plano", cor: COR_CINZA, negrito: false });
    expect(diferencaDoTipo("metas", 2.5, 5)).toEqual({ texto: "▼ 2,5 pts", cor: COR_CINZA, negrito: false });
    expect(diferencaDoTipo("metas", 7, 5)).toMatchObject({ texto: "▲ 2 pts", cor: COR_AVISO, negrito: true });
  });

  it("Investimentos: acima do plano é verde, abaixo é laranja", () => {
    expect(diferencaDoTipo("investimentos", 31.2, 25)).toEqual({
      texto: "▲ 6,2 pts",
      cor: COR_BOA,
      negrito: true,
    });
    expect(diferencaDoTipo("investimentos", -5, 25)).toEqual({
      texto: "▼ 30 pts",
      cor: COR_AVISO,
      negrito: false,
    });
  });

  it("renda zero: realizado em traço e sem diferença", () => {
    expect(textoDoPlano(35, null)).toBe("Plano 35% · realizado —");
    expect(diferencaDoTipo("fixos", null, 35)).toBeNull();
    expect(posicaoDaBarra(null)).toBe(0);
  });

  it("cenário 8: gastou a mais, em vermelho e em valor absoluto", () => {
    expect(
      totaisDoModelo({ incomeCents: 100000, spentCents: 150000, savedCents: -50000, keptUsdCents: null }),
    ).toMatchObject({ economizouRotulo: "Gastou a mais", economizou: 50000, economizouCor: COR_PERDA });
    expect(
      totaisDoModelo({ incomeCents: 100000, spentCents: 50000, savedCents: 50000, keptUsdCents: null }),
    ).toMatchObject({ economizouRotulo: "Economizou", economizouCor: "#1E9E63" });
  });

  it("título com ano só quando não é o atual; período com o fechamento", () => {
    expect(tituloDoMes("2026-09", 2026)).toBe("Setembro");
    expect(tituloDoMes("2025-12", 2026)).toBe("Dezembro de 2025");
    expect(periodoDoCiclo({ key: "2026-09", startsOn: "2026-09-11", endsOn: "2026-10-10" })).toBe(
      "11/09 – 10/10 · fechado em 10/10",
    );
  });

  it("plurais e textos fixos", () => {
    expect(textoParaRevisar(1)).toBe("1 transação para revisar");
    expect(textoParaRevisar(3)).toBe("3 transações para revisar");
    expect(rotuloDaFilha("Higienópolis", 35, "Mercado")).toBe("Higienópolis · 35% do Mercado");
  });

  it("contas fixas: a mais, a menos e igual", () => {
    expect(diferencaDasContas(524000, 541000)).toEqual({ texto: "170,00 a mais", cor: COR_AVISO });
    expect(diferencaDasContas(541000, 524000)).toEqual({ texto: "170,00 a menos", cor: COR_BOA });
    expect(diferencaDasContas(1, 1).texto).toBe("como o previsto");
  });

  it("variação da filha contra o mês anterior", () => {
    expect(variacaoContraOAnterior(56000, 44000)).toEqual({ texto: "▲ 120,00", cor: COR_AVISO });
    expect(variacaoContraOAnterior(44000, 56000)).toEqual({ texto: "▼ 120,00", cor: COR_BOA });
    expect(variacaoContraOAnterior(1, 1)).toBeNull();
  });

  it("Pix que aceitava cartão e larguras das barras", () => {
    const base = { id: "p", name: "Mercado", localDate: "2026-09-25", amountCents: -21000 };
    expect(detalheDoPix({ ...base, categoryName: "Mercado", cardWouldAccept: true })).toEqual({
      texto: "25/09 · Mercado · aceita cartão",
      aceita: true,
    });
    expect(detalheDoPix({ ...base, categoryName: "Mercado", cardWouldAccept: false }).texto).toBe(
      "25/09 · Mercado",
    );
    expect(larguraEmPct(50, 200)).toBe(25);
    expect(larguraEmPct(5, 0)).toBe(0);
    expect(posicaoDaBarra(25)).toBe(50);
    expect(posicaoDaBarra(80)).toBe(100);
  });
});
