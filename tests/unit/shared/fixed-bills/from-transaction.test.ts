import { describe, expect, it } from "vitest";
import {
  billFromTransaction,
  matchTargetFor,
  type PagamentoParaConta,
  paymentMethodFor,
  projectedCents,
} from "../../../../src/shared/fixed-bills/from-transaction";

const base: PagamentoParaConta = {
  movement: "boleto",
  amountCents: -13100,
  localDate: "2026-10-18",
  customName: null,
  counterpartyName: null,
  originalDescription: "[TEST] PAGTO SABESP",
  establishmentKey: "[TEST] PAGTO SABESP",
  counterpartyKey: "|",
  categoryId: "k1",
  spendType: "fixos",
};

describe("paymentMethodFor", () => {
  it("mapeia cada movimento para a forma", () => {
    expect(paymentMethodFor("compra")).toBe("cartao");
    expect(paymentMethodFor("boleto")).toBe("boleto");
    expect(paymentMethodFor("debito")).toBe("debito");
    expect(paymentMethodFor("outro")).toBe("debito");
    expect(paymentMethodFor("pix_enviado")).toBe("pix");
    expect(paymentMethodFor("ted_enviada")).toBe("pix");
    expect(paymentMethodFor("pagamento_fatura")).toBeNull();
    expect(paymentMethodFor("estorno")).toBeNull();
  });
});

describe("matchTargetFor", () => {
  it("usa o estabelecimento nas saídas comuns e o destinatário no Pix e na TED", () => {
    expect(matchTargetFor(base)).toEqual({ scope: "estabelecimento", value: "[TEST] PAGTO SABESP" });
    expect(
      matchTargetFor({ ...base, movement: "pix_enviado", counterpartyKey: "[TEST] JOAO|•••.456.789-••" }),
    ).toEqual({ scope: "destinatario", value: "[TEST] JOAO|•••.456.789-••" });
    expect(matchTargetFor({ ...base, movement: "outro" })?.scope).toBe("estabelecimento");
  });
  it("sem chave possível, o valor é nulo; movimento sem escopo é nulo", () => {
    expect(matchTargetFor({ ...base, establishmentKey: "  " })?.value).toBeNull();
    expect(matchTargetFor({ ...base, movement: "pix_enviado" })?.value).toBeNull();
    expect(matchTargetFor({ ...base, movement: "pagamento_fatura" })).toBeNull();
  });
});

describe("billFromTransaction", () => {
  it("boleto: forma, dia do pagamento, aviso ligado, valor absoluto, categoria e tipo", () => {
    expect(billFromTransaction(base)).toMatchObject({
      name: "[TEST] PAGTO SABESP",
      paymentMethod: "boleto",
      dueDay: 18,
      amountCents: 13100,
      remind3Days: true,
      categoryId: "k1",
      spendType: "fixos",
    });
  });
  it("cartão: sem vencimento e sem aviso", () => {
    expect(billFromTransaction({ ...base, movement: "compra" })).toMatchObject({
      paymentMethod: "cartao",
      dueDay: null,
      remind3Days: false,
    });
  });
  it("o nome mostrado vem do nome corrigido ou do destinatário", () => {
    expect(billFromTransaction({ ...base, customName: "Água" })?.name).toBe("Água");
    expect(
      billFromTransaction({ ...base, movement: "pix_enviado", counterpartyName: "[TEST] JOAO" })?.name,
    ).toBe("Pix para [TEST] JOAO");
  });
  it("movimento sem conta possível devolve nulo", () => {
    expect(billFromTransaction({ ...base, movement: "estorno" })).toBeNull();
  });
});

describe("projectedCents", () => {
  it("usa o pago no ciclo anterior, soma os pagamentos e as ocorrências pagas sem transação", () => {
    expect(projectedCents(1, { linkedCents: 25000, paidWithoutTransactionCents: 0 })).toBe(25000);
    expect(projectedCents(1, { linkedCents: 10000 + 15000, paidWithoutTransactionCents: 0 })).toBe(25000);
    expect(projectedCents(1, { linkedCents: 10000, paidWithoutTransactionCents: 5000 })).toBe(15000);
  });
  it("sem pagamento no anterior, usa o último valor pago ou a estimativa", () => {
    expect(projectedCents(12990, null)).toBe(12990);
    expect(projectedCents(12990, { linkedCents: 0, paidWithoutTransactionCents: 0 })).toBe(12990);
  });
});
