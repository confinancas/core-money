import { describe, expect, it } from "vitest";
import { mesDaFatura } from "../../../../src/shared/cards/mes-da-fatura";

describe("mesDaFatura", () => {
  it("é o mês do vencimento, como o banco chama a fatura", () => {
    expect(mesDaFatura({ closesOn: "2026-12-05", dueOn: "2026-12-15" })).toBe("2026-12");
    expect(mesDaFatura({ closesOn: "2026-11-28", dueOn: "2026-12-05" })).toBe("2026-12");
  });

  it("sem vencimento, usa o mês do fechamento", () => {
    expect(mesDaFatura({ closesOn: "2026-11-28", dueOn: null })).toBe("2026-11");
  });
});
