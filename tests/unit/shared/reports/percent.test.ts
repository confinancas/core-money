import { describe, expect, it } from "vitest";
import {
  deltaPts,
  formatPct,
  formatPts,
  isOnPlan,
  realizedPct,
} from "../../../../src/shared/reports/percent";

describe("percent do relatório", () => {
  it("realizedPct arredonda em 1 casa e não tem percentual com renda zero", () => {
    expect(realizedPct(646000, 1656870)).toBe(39);
    expect(realizedPct(41000, 1656870)).toBe(2.5);
    expect(realizedPct(516870, 1656870)).toBe(31.2);
    expect(realizedPct(100, 0)).toBeNull();
  });
  it("deltaPts e no plano", () => {
    expect(deltaPts(39, 35)).toBe(4);
    expect(deltaPts(2.5, 5)).toBe(-2.5);
    expect(deltaPts(31.2, 25)).toBe(6.2);
    expect(deltaPts(4.3, 0)).toBe(4.3);
    expect(isOnPlan(deltaPts(5, 5))).toBe(true);
    expect(isOnPlan(0.04)).toBe(true);
    expect(isOnPlan(0.1)).toBe(false);
  });
  it("formatPct e formatPts", () => {
    expect(formatPct(39)).toBe("39%");
    expect(formatPct(2.5)).toBe("2,5%");
    expect(formatPts(4)).toBe("4 pts");
    expect(formatPts(-2.5)).toBe("2,5 pts");
  });
});
