import { describe, expect, it } from "vitest";
import type { ReciboDaRenda, RendaDoCiclo } from "../../src/shared/income";
import {
  caminhoDoPix,
  etiquetaDoSubtipo,
  linhaDoPendente,
  mostraFicouEmDolar,
  parteDaRenda,
  passouDoQueFicou,
  podeConfirmar,
  podeFicarTudoEmDolar,
  proporcoesDaBarra,
  reciboDesfazivel,
  rotuloDoCiclo,
  subtituloDoCartao,
  tituloDaEntrada,
  tituloDoPendente,
} from "../../src/web/screens/renda/format";

const recibo = (extras: Partial<ReciboDaRenda> = {}): ReciboDaRenda => ({
  id: "r1",
  receivedOn: "2026-10-05",
  amountCents: 400_000,
  extraCents: 0,
  confirmedBy: "extrato",
  manual: false,
  transactionId: "t1",
  movement: "pix_recebido",
  customName: null,
  counterpartyName: null,
  originalDescription: null,
  cardInstitution: null,
  ...extras,
});

const renda = (extras: Partial<RendaDoCiclo> = {}): RendaDoCiclo => ({
  id: "f1",
  name: "[TEST] Renda",
  currency: "BRL",
  amountCents: 500_000,
  usualDay: 5,
  arrival: "auto",
  statementText: "[TEST] EXTRATO",
  keptUsdIsInvestment: false,
  received: false,
  expectedBrlCents: 500_000,
  broughtCents: 0,
  keptCents: 0,
  paidCents: 0,
  fx: null,
  fxPending: false,
  receipts: [],
  ...extras,
});

describe("rotuloDoCiclo e caminhoDoPix", () => {
  it("mês do ciclo em minúsculas e datas do ciclo", () => {
    expect(rotuloDoCiclo("2026-09", "2026-09-11", "2026-10-10")).toBe("Ciclo de setembro · 11/09 – 10/10");
  });
  it("atalho com opção; o voltar é o do histórico, para cair no ciclo que estava aberto", () => {
    expect(caminhoDoPix("abc", "variavel")).toBe("/pix-recebido/abc?opcao=variavel");
    expect(caminhoDoPix("abc")).toBe("/pix-recebido/abc");
  });
});

describe("proporcoesDaBarra", () => {
  it("o protótipo soma 100 e mantém a ordem", () => {
    const [a, b, c] = proporcoesDaBarra(1_100_000, 56_870, 500_000);
    expect(a + b + c).toBe(100);
    expect([a, b, c]).toEqual([66, 4, 30]);
  });
  it("total zero é barra vazia; trecho zero fica zero", () => {
    expect(proporcoesDaBarra(0, 0, 0)).toEqual([0, 0, 0]);
    expect(proporcoesDaBarra(100, 0, 100)).toEqual([50, 0, 50]);
  });
  it("sempre soma 100", () => {
    for (const [x, y, z] of [
      [1, 1, 1],
      [7, 3, 1],
      [999, 1, 0],
      [33, 33, 34],
    ] as const) {
      expect(proporcoesDaBarra(x, y, z).reduce((s, v) => s + v, 0)).toBe(100);
    }
  });
});

describe("partes da renda", () => {
  const r = renda({ name: "[TEST] Dólar", statementText: "[TEST] PAGADORA" });
  it("extrato: nome do extrato, ou o nome dado, ou o da renda", () => {
    expect(parteDaRenda(recibo(), r)).toMatchObject({
      title: "[TEST] PAGADORA",
      line: "05/10 · entrou na conta",
      transactionId: "t1",
      manual: false,
      amountCents: 400_000,
      extraCents: 0,
    });
    expect(parteDaRenda(recibo({ customName: "[TEST] Higlobe" }), r).title).toBe("[TEST] Higlobe");
    expect(parteDaRenda(recibo({ originalDescription: "[TEST] SALARIO" }), r).title).toBe("[TEST] SALARIO");
    expect(parteDaRenda(recibo(), { name: "[TEST] Dólar", statementText: null }).title).toBe("[TEST] Dólar");
  });
  it("Pix recebido: nome dado ou Pix de NOME, e leva à transação", () => {
    const pix = parteDaRenda(
      recibo({ confirmedBy: "pessoa", receivedOn: "2026-10-10", counterpartyName: "[TEST] MARIANA S" }),
      r,
    );
    expect(pix).toMatchObject({
      title: "Pix de [TEST] MARIANA S",
      line: "10/10 · Pix recebido",
      transactionId: "t1",
    });
    expect(parteDaRenda(recibo({ confirmedBy: "regra", customName: "[TEST] Mãe" }), r).title).toBe(
      "[TEST] Mãe",
    );
    expect(parteDaRenda(recibo({ confirmedBy: "regra" }), r).title).toBe("Pix recebido");
  });
  it("pagou a fatura: Pix de terceiros", () => {
    expect(
      parteDaRenda(
        recibo({ confirmedBy: "pessoa", receivedOn: "2026-10-08", cardInstitution: "[TEST] Nubank" }),
        r,
      ),
    ).toMatchObject({
      title: "Pix de terceiros",
      line: "08/10 · pagou a fatura [TEST] Nubank",
      transactionId: "t1",
    });
  });
  it("manual e manual de 0,00", () => {
    const manual = { manual: true, transactionId: null, confirmedBy: "pessoa" as const };
    expect(parteDaRenda(recibo(manual), r)).toMatchObject({
      title: "Lançado à mão",
      line: "05/10 · confirmado à mão",
      manual: true,
    });
    expect(parteDaRenda(recibo({ ...manual, amountCents: 0 }), r)).toMatchObject({
      title: "Ficou tudo em dólar",
      amountCents: 0,
    });
  });
});

describe("subtítulo e botões do cartão", () => {
  it("real: por forma e estado", () => {
    const um = [recibo({ receivedOn: "2026-10-05" })];
    expect(subtituloDoCartao(renda({ received: true, receipts: um }))).toBe(
      "Automático pelo Open Finance · 05/10",
    );
    expect(subtituloDoCartao(renda({ arrival: "manual", received: true, receipts: um }))).toBe(
      "Confirmado à mão · 05/10",
    );
    expect(subtituloDoCartao(renda())).toBe("Ainda não caiu neste ciclo · costuma cair dia 5");
  });
  it("dólar: cotação, aguardando e ainda não caiu", () => {
    const fx = { rateE4: 55_000, rate: "5,50", date: "2026-10-05" };
    expect(subtituloDoCartao(renda({ currency: "USD", received: true, fx }))).toBe(
      "Cotação de referência: 5,50 em 05/10, dia em que caiu",
    );
    expect(subtituloDoCartao(renda({ currency: "USD", received: true, fxPending: true }))).toBe(
      "Cotação de referência: aguardando a do dia em que caiu",
    );
    expect(subtituloDoCartao(renda({ currency: "USD" }))).toBe(
      "Ainda não caiu neste ciclo · costuma cair dia 5",
    );
  });
  it("Confirmar, Ficou tudo em dólar e Ficou em dólar", () => {
    expect(podeConfirmar(renda({ arrival: "manual" }))).toBe(true);
    expect(podeConfirmar(renda({ arrival: "manual", received: true }))).toBe(false);
    expect(podeConfirmar(renda())).toBe(false);
    const usd = renda({ currency: "USD", arrival: "partes", keptUsdIsInvestment: true });
    expect(podeFicarTudoEmDolar(usd)).toBe(true);
    expect(podeFicarTudoEmDolar({ ...usd, keptUsdIsInvestment: false })).toBe(false);
    expect(podeFicarTudoEmDolar({ ...usd, received: true })).toBe(false);
    expect(podeFicarTudoEmDolar({ ...usd, arrival: "manual" })).toBe(false);
    const fx = { rateE4: 55_000, rate: "5,50", date: "2026-10-05" };
    expect(mostraFicouEmDolar({ ...usd, received: true, fx })).toBe(true);
    expect(mostraFicouEmDolar({ ...usd, received: true, fx: null, fxPending: true })).toBe(false);
    expect(mostraFicouEmDolar({ ...usd, received: true, fx, keptUsdIsInvestment: false })).toBe(false);
  });
  it("despesas pagas direto dele avisam quando passam do que ficou em dólar no ciclo", () => {
    const usd = renda({ currency: "USD", expectedBrlCents: 1_100_000, broughtCents: 400_000 });
    expect(passouDoQueFicou({ ...usd, paidCents: 700_000 })).toBe(false);
    expect(passouDoQueFicou({ ...usd, paidCents: 700_001 })).toBe(true);
    expect(passouDoQueFicou({ ...usd, paidCents: 700_001, expectedBrlCents: null })).toBe(false);
  });
  it("Desfazer do subtítulo: só renda em real manual com recebimento manual", () => {
    const manual = recibo({ manual: true, transactionId: null });
    expect(reciboDesfazivel(renda({ arrival: "manual", received: true, receipts: [manual] }))).toBe(manual);
    expect(reciboDesfazivel(renda({ arrival: "auto", received: true, receipts: [manual] }))).toBeNull();
    expect(reciboDesfazivel(renda({ currency: "USD", arrival: "manual", receipts: [manual] }))).toBeNull();
  });
});

describe("linhas da variável e dos pendentes", () => {
  const base = {
    customName: null,
    counterpartyName: null,
    movement: "pix_recebido",
    originalDescription: "[TEST] Desc",
  };
  it("título: nome dado, Pix de NOME, Rendimento, descrição", () => {
    expect(tituloDaEntrada({ ...base, customName: "[TEST] Venda no OLX" })).toBe("[TEST] Venda no OLX");
    expect(tituloDaEntrada({ ...base, counterpartyName: "PEDRO A" })).toBe("Pix de PEDRO A");
    expect(tituloDaEntrada({ ...base, movement: "rendimento" })).toBe("Rendimento");
    expect(tituloDaEntrada({ ...base, movement: "outro" })).toBe("[TEST] Desc");
  });
  it("etiqueta do subtipo; rendimento sem subtipo é Rendimento", () => {
    expect(etiquetaDoSubtipo({ incomeSubtype: "venda", movement: "pix_recebido" })).toBe("Venda");
    expect(etiquetaDoSubtipo({ incomeSubtype: "cashback", movement: "pix_recebido" })).toBe("Cashback");
    expect(etiquetaDoSubtipo({ incomeSubtype: null, movement: "rendimento" })).toBe("Rendimento");
    expect(etiquetaDoSubtipo({ incomeSubtype: null, movement: "pix_recebido" })).toBeNull();
  });
  it("pendente: título por movimento e linha", () => {
    expect(tituloDoPendente("pix_recebido")).toBe("Pix recebido");
    expect(tituloDoPendente("ted_recebida")).toBe("TED recebida");
    expect(
      linhaDoPendente({ localDate: "2026-10-10", counterpartyName: "MARIANA S", institutionName: "Inter" }),
    ).toBe("10/10 · de MARIANA S · Inter");
    expect(linhaDoPendente({ localDate: "2026-10-10", counterpartyName: null, institutionName: null })).toBe(
      "10/10",
    );
  });
});
