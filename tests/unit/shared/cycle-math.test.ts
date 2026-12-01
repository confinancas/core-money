import { describe, expect, it } from "vitest";
import { dailyTargetCents, divRound, spendLimitCents } from "../../../src/shared/cycle-math";

describe("divRound", () => {
  it("arredonda meia unidade para longe do zero", () => {
    expect(divRound(2153931, 2)).toBe(1076966);
    expect(divRound(1, 2)).toBe(1);
    expect(divRound(-1, 2)).toBe(-1);
    expect(divRound(-3, 2)).toBe(-2);
    expect(divRound(5, -2)).toBe(-3);
    expect(divRound(1783760, 100)).toBe(17838);
  });
  it("divisor 1, zero e sem -0", () => {
    expect(divRound(7, 1)).toBe(7);
    expect(divRound(-7, 1)).toBe(-7);
    expect(Object.is(divRound(0, 5), 0)).toBe(true);
    expect(Object.is(divRound(-1, 3), 0)).toBe(true);
  });
  it("entradas não inteiras ou divisor zero lançam", () => {
    expect(() => divRound(1.5, 2)).toThrow();
    expect(() => divRound(1, 0.5)).toThrow();
    expect(() => divRound(1, 0)).toThrow();
  });
});

describe("limite e meta (cenários 1 a 3 e 10)", () => {
  it("os números do protótipo: 16.568,70 × 65% e (10.769,66 − 5.240,00) ÷ 31", () => {
    const limite = spendLimitCents(1656870, 65);
    expect(limite).toBe(1076966);
    expect(dailyTargetCents(limite, 524000, 31)).toBe(17838);
  });
  it("sem renda anterior, sem limite e sem meta", () => {
    expect(spendLimitCents(0, 65)).toBeNull();
    expect(dailyTargetCents(null, 524000, 31)).toBeNull();
  });
  it("ciclo de transição de 24 dias divide por 24; a meta pode ser negativa", () => {
    expect(dailyTargetCents(1076966, 524000, 24)).toBe(divRound(552966, 24));
    expect(dailyTargetCents(100000, 200000, 30)).toBe(-3333);
  });
});
