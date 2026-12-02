import { describe, expect, it } from "vitest";
import type { ContaPendente, FaturaPendente } from "../../../../src/shared/api/payables";
import {
  faltaOuSobra,
  listaDeBancos,
  mesSeguinte,
  secoesDasPendentes,
  subtituloDaPaga,
  subtituloDaPendente,
  textoDePagas,
  textoDePendentes,
  textoDosSaldos,
  tituloDoCiclo,
  vencimento,
} from "../../../../src/web/screens/contas/view-model";

const HOJE = "2026-10-11";
const conta = (o: Partial<ContaPendente> = {}): ContaPendente => ({
  kind: "conta",
  id: "o1",
  fixedBillId: "f1",
  label: "Vivo",
  dueOn: "2026-10-19",
  paymentMethod: "boleto",
  amountCents: 100,
  estimated: true,
  ...o,
});
const fatura = (o: Partial<FaturaPendente> = {}): FaturaPendente => ({
  kind: "fatura",
  id: "b1",
  cardId: "c1",
  label: "Fatura Itaú",
  dueOn: "2026-10-15",
  amountCents: 100,
  ...o,
});

describe("vencimento", () => {
  it.each([
    ["2026-10-10", "Venceu em 10/10", "falta"],
    ["2026-10-11", "Vence hoje", "aviso"],
    ["2026-10-12", "Vence amanhã", "aviso"],
    ["2026-10-15", "Vence 15/10 · em 4 dias", "aviso"],
    ["2026-10-16", "Vence 16/10 · em 5 dias", "aviso"],
    ["2026-10-17", "Vence 17/10", "cinza"],
  ])("%s", (dia, texto, tom) => {
    expect(vencimento(dia, HOJE)).toEqual({ texto, tom });
  });
  it("sem vencimento", () => expect(vencimento(null, HOJE).tom).toBe("cinza"));
});

describe("subtítulos", () => {
  it("fatura e conta fixa com a forma e o estimado", () => {
    expect(subtituloDaPendente(fatura(), HOJE).texto).toBe("Vence 15/10 · em 4 dias");
    expect(subtituloDaPendente(conta(), HOJE)).toEqual({
      texto: "Boleto · vence 19/10 · estimado",
      tom: "cinza",
    });
    expect(
      subtituloDaPendente(conta({ paymentMethod: "pix", estimated: false, dueOn: "2026-10-08" }), HOJE),
    ).toEqual({ texto: "Pix · venceu em 08/10", tom: "falta" });
    expect(subtituloDaPendente(conta({ paymentMethod: "debito" }), HOJE).texto).toContain(
      "Débito automático · ",
    );
    expect(subtituloDaPendente(conta({ paymentMethod: "cartao" }), HOJE)).toEqual({
      texto: "Cartão · entra na fatura",
      tom: "cinza",
    });
  });
  it("pagas", () => {
    const base = { id: "x", fixedBillId: "f", label: "A", paidOn: "2026-10-06", amountCents: 1 };
    expect(subtituloDaPaga({ kind: "conta", ...base, paymentMethod: "boleto", matched: true })).toBe(
      "Pago 06/10 · conferido no extrato",
    );
    expect(subtituloDaPaga({ kind: "conta", ...base, paymentMethod: "pix", matched: false })).toBe(
      "Pago 06/10 · marcada por vocês",
    );
    expect(subtituloDaPaga({ kind: "conta", ...base, paymentMethod: "cartao", matched: true })).toBe(
      "Na fatura · 06/10",
    );
    expect(
      subtituloDaPaga({
        kind: "fatura",
        id: "b",
        cardId: "c",
        label: "F",
        paidOn: "2026-10-08",
        amountCents: 1,
      }),
    ).toBe("Paga 08/10");
  });
});

describe("balões, título e depósito", () => {
  it("plurais", () => {
    expect([0, 1, 3].map(textoDePendentes)).toEqual(["Nada pendente", "1 pendente", "3 pendentes"]);
    expect(textoDePagas(5, 8)).toBe("5 de 8 pagas");
  });
  it("título do ciclo e mês seguinte", () => {
    expect(tituloDoCiclo("2026-10", "2026-10-11", "2026-11-10")).toBe("Ciclo de outubro · 11/10 – 10/11");
    expect(mesSeguinte("2026-10")).toBe("novembro");
    expect(mesSeguinte("2026-12")).toBe("janeiro");
  });
  it("falta ou sobra", () => {
    expect(faltaOuSobra(183980)).toEqual({ rotulo: "Falta cobrir", cents: 183980, sobra: false });
    expect(faltaOuSobra(-500)).toEqual({ rotulo: "Sobra", cents: 500, sobra: true });
    expect(faltaOuSobra(0)).toMatchObject({ rotulo: "Sobra", cents: 0 });
  });
  it("bancos com e", () => {
    expect(listaDeBancos([])).toBe("");
    expect(listaDeBancos(["Itaú"])).toBe("Itaú");
    expect(listaDeBancos(["Itaú", "Inter"])).toBe("Itaú e Inter");
    expect(listaDeBancos(["Itaú", "Bradesco", "Inter", "Nubank"])).toBe("Itaú, Bradesco, Inter e Nubank");
  });
  it("saldos de hoje e de outro dia", () => {
    expect(textoDosSaldos("2026-10-11T12:30:00.000Z", ["Itaú", "Inter"], HOJE)).toBe(
      "Saldos de hoje às 09:30 · Itaú e Inter somados",
    );
    expect(textoDosSaldos("2026-10-08T12:30:00.000Z", ["Itaú"], HOJE)).toBe(
      "Saldos de 08/10 às 09:30 · Itaú somados",
    );
  });
});

describe("seções", () => {
  it("por vencimento, sem vencimento e conta no cartão por último", () => {
    const r = secoesDasPendentes([
      conta({ id: "a", dueOn: null }),
      conta({ id: "b", dueOn: "2026-10-25", paymentMethod: "cartao" }),
      conta({ id: "c", dueOn: "2026-10-20" }),
      conta({ id: "d", dueOn: "2026-10-12" }),
      fatura({ id: "f2", dueOn: "2026-10-20" }),
      fatura({ id: "f1", dueOn: "2026-10-05" }),
    ]);
    expect(r.faturas.map((f) => f.id)).toEqual(["f1", "f2"]);
    expect(r.contas.map((c) => c.id)).toEqual(["d", "c", "a", "b"]);
  });
});
