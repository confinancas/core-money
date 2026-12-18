import { describe, expect, it } from "vitest";
import {
  type ContaComSaldo,
  chequeEspecialDe,
  nomesDasContas,
  resumoDosSaldos,
} from "../../../src/shared/saldos";

// Saldo em conta (TASK-0225). Dados [TEST].

const conta = (id: string, mudancas: Partial<ContaComSaldo> = {}): ContaComSaldo => ({
  id,
  bankName: `[TEST] ${id}`,
  bankColor: null,
  connectionLabel: "[TEST] Conexão",
  kind: "corrente",
  name: "[TEST] Conta",
  balanceCents: 0,
  overdraftCents: 0,
  balanceAt: "2026-12-18T03:00:00.000Z",
  ...mudancas,
});

describe("chequeEspecialDe", () => {
  it("saldo negativo é cheque especial, e o uso do limite à parte também, sem contar duas vezes", () => {
    expect(chequeEspecialDe(conta("a", { balanceCents: -248_310 }))).toBe(248_310);
    expect(chequeEspecialDe(conta("a", { balanceCents: 0, overdraftCents: 57_000 }))).toBe(57_000);
    expect(chequeEspecialDe(conta("a", { balanceCents: -57_000, overdraftCents: 57_000 }))).toBe(57_000);
    expect(chequeEspecialDe(conta("a", { kind: "poupanca", balanceCents: -100 }))).toBe(0);
  });
});

describe("resumoDosSaldos", () => {
  it("uma conta cobre o negativo da outra: uma transferência, e nada sobra no cheque especial", () => {
    const r = resumoDosSaldos([
      conta("neg", { balanceCents: -82_000 }),
      conta("pos", { balanceCents: 150_000 }),
    ]);
    expect(r.saldoCents).toBe(68_000);
    expect(r.chequeCents).toBe(82_000);
    expect(r.transferencias).toEqual([{ deId: "pos", paraId: "neg", cents: 82_000 }]);
    expect(r.restanteCents).toBe(0);
  });

  it("cobre só uma parte: transfere o que tem e diz quanto fica", () => {
    const r = resumoDosSaldos([
      conta("neg", { balanceCents: -248_310 }),
      conta("pos", { balanceCents: 61_420 }),
      conta("centavos", { balanceCents: 80 }),
    ]);
    expect(r.saldoCents).toBe(-248_310 + 61_420 + 80);
    expect(r.transferencias).toEqual([{ deId: "pos", paraId: "neg", cents: 61_420 }]);
    expect(r.restanteCents).toBe(248_310 - 61_420);
  });

  it("a corrente vem antes da poupança e da caixinha, e o guardado fica fora do saldo", () => {
    const r = resumoDosSaldos([
      conta("neg", { overdraftCents: 30_000 }),
      conta("poup", { kind: "poupanca", balanceCents: 900_000 }),
      conta("corr", { balanceCents: 20_000 }),
      conta("caix", { kind: "caixinha", balanceCents: 5_000 }),
    ]);
    expect(r.transferencias).toEqual([
      { deId: "corr", paraId: "neg", cents: 20_000 },
      { deId: "poup", paraId: "neg", cents: 10_000 },
    ]);
    expect(r.saldoCents).toBe(-30_000 + 20_000);
    expect(r.guardadoCents).toBe(905_000);
    expect(r.restanteCents).toBe(0);
  });

  it("duas contas no negativo dividem a mesma sobra, a maior dívida primeiro", () => {
    const r = resumoDosSaldos([
      conta("pouco", { balanceCents: -10_000 }),
      conta("muito", { balanceCents: -40_000 }),
      conta("pos", { balanceCents: 45_000 }),
    ]);
    expect(r.transferencias).toEqual([
      { deId: "pos", paraId: "muito", cents: 40_000 },
      { deId: "pos", paraId: "pouco", cents: 5_000 },
    ]);
    expect(r.restanteCents).toBe(5_000);
  });

  it("sobra abaixo de 10,00 não vira sugestão, e conta no negativo nunca é fonte", () => {
    const r = resumoDosSaldos([
      conta("neg", { balanceCents: -5_000 }),
      conta("pouco", { balanceCents: 999 }),
      conta("estranha", { balanceCents: 80_000, overdraftCents: 1_000 }),
    ]);
    expect(r.transferencias).toEqual([]);
    expect(r.restanteCents).toBe(6_000);
    // A conta com saldo e uso do limite soma como no "Quanto depositar", mas nunca é fonte.
    expect(r.saldoCents).toBe(-5_000 + 999 + 80_000 - 1_000);
  });

  it("fonte que fica com menos de 10,00 depois de uma transferência não paga a dívida seguinte", () => {
    const r = resumoDosSaldos([
      conta("grande", { balanceCents: -40_000 }),
      conta("pequena", { balanceCents: -10_000 }),
      conta("pos", { balanceCents: 40_500 }),
    ]);
    expect(r.transferencias).toEqual([{ deId: "pos", paraId: "grande", cents: 40_000 }]);
    expect(r.restanteCents).toBe(10_000);
  });

  it("o resto miúdo de uma dívida que já recebeu transferência não vira outra transferência", () => {
    const r = resumoDosSaldos([
      conta("neg", { balanceCents: -40_000 }),
      conta("corr", { balanceCents: 39_999 }),
      conta("poup", { kind: "poupanca", balanceCents: 500_000 }),
    ]);
    expect(r.transferencias).toEqual([{ deId: "corr", paraId: "neg", cents: 39_999 }]);
    expect(r.restanteCents).toBe(1);
  });

  it("sem conta no negativo, sem transferência", () => {
    const r = resumoDosSaldos([conta("a", { balanceCents: 10_000 })]);
    expect(r).toEqual({
      saldoCents: 10_000,
      guardadoCents: 0,
      chequeCents: 0,
      transferencias: [],
      restanteCents: 0,
    });
  });
});

describe("nomesDasContas", () => {
  it("corrente pelo banco, poupança e caixinha com o tipo, e o rótulo da conexão quando o nome repete", () => {
    const nomes = nomesDasContas([
      conta("a", { bankName: "[TEST] Nubank", connectionLabel: "[TEST] Ana" }),
      conta("b", { bankName: "[TEST] Nubank", connectionLabel: "[TEST] Bia" }),
      conta("c", { bankName: "[TEST] Inter", kind: "poupanca" }),
      conta("d", { bankName: "[TEST] Nubank", kind: "caixinha", name: "[TEST] Viagem" }),
    ]);
    expect([...nomes.values()]).toEqual([
      "[TEST] Nubank ([TEST] Ana)",
      "[TEST] Nubank ([TEST] Bia)",
      "Poupança [TEST] Inter",
      "[TEST] Viagem · [TEST] Nubank",
    ]);
  });
});
