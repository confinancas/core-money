import { describe, expect, it } from "vitest";
import { dueDateForCycle } from "../../../../src/shared/fixed-bills/due-date";

const ciclo = (startsOn: string, endsOn: string) => ({ startsOn, endsOn });

describe("dueDateForCycle (TASK-0406)", () => {
  it("dia 18 no ciclo 11/10 a 10/11 vence em 18/10/2026 (cenário 1)", () => {
    expect(dueDateForCycle(18, ciclo("2026-10-11", "2026-11-10"))).toBe("2026-10-18");
  });
  it("dia 31 no ciclo 11/02 a 10/03/2027 vence em 28/02/2027 (cenário 2)", () => {
    expect(dueDateForCycle(31, ciclo("2027-02-11", "2027-03-10"))).toBe("2027-02-28");
  });
  it("não ajusta para dia útil: 18/10/2026 é domingo e continua 18/10 (cenário 3)", () => {
    expect(new Date("2026-10-18T12:00:00Z").getUTCDay()).toBe(0);
    expect(dueDateForCycle(18, ciclo("2026-10-11", "2026-11-10"))).toBe("2026-10-18");
  });
  it("dia 1 cai no mês do fim do ciclo, e dia 10 no último dia do ciclo", () => {
    expect(dueDateForCycle(1, ciclo("2026-10-11", "2026-11-10"))).toBe("2026-11-01");
    expect(dueDateForCycle(10, ciclo("2026-10-11", "2026-11-10"))).toBe("2026-11-10");
    expect(dueDateForCycle(11, ciclo("2026-10-11", "2026-11-10"))).toBe("2026-10-11");
  });
  it("dia 31 em abril vira 30, e em ciclo que começa no dia 1 fica no mesmo mês", () => {
    expect(dueDateForCycle(31, ciclo("2026-04-11", "2026-05-10"))).toBe("2026-04-30");
    expect(dueDateForCycle(31, ciclo("2026-11-01", "2026-11-30"))).toBe("2026-11-30");
  });
  it("dia 29, 30 e 31 em fevereiro de ano bissexto", () => {
    expect(dueDateForCycle(30, ciclo("2028-02-01", "2028-02-29"))).toBe("2028-02-29");
  });
});
