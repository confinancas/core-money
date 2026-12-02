import { describe, expect, it } from "vitest";
import {
  detalheDaLinha,
  periodoDoPix,
  textoForaDosCalculos,
  tituloDoPix,
  voltarDoPix,
} from "../../../../src/web/screens/pix-do-mes/view-model";

const item = { id: "t1", name: "[TEST]", localDate: "2026-09-25", amountCents: -100, hidden: false };

describe("view-model do Pix do mês", () => {
  it("subtítulo da linha: com e sem categoria, e aceita cartão", () => {
    expect(detalheDaLinha({ ...item, categoryName: "Mercado", cardWouldAccept: false })).toEqual({
      texto: "25/09 · Mercado",
      aceita: false,
    });
    expect(detalheDaLinha({ ...item, categoryName: null, cardWouldAccept: false }).texto).toBe(
      "25/09 · Sem categoria",
    );
    expect(detalheDaLinha({ ...item, categoryName: "Mercado", cardWouldAccept: true })).toEqual({
      texto: "25/09 · Mercado · aceita cartão",
      aceita: true,
    });
  });

  it("título, período e volta do ciclo fechado e do atual", () => {
    const fechado = { key: "2026-09", startsOn: "2026-09-11", endsOn: "2026-10-10", closed: true };
    const atual = { key: "2026-10", startsOn: "2026-10-11", endsOn: "2026-11-10", closed: false };
    expect(tituloDoPix("2026-09")).toBe("Pix de setembro");
    expect(periodoDoPix(fechado)).toBe("11/09 – 10/10");
    expect(periodoDoPix(atual)).toBe("11/10 – hoje");
    expect(voltarDoPix(fechado)).toBe("/relatorio/2026-09");
    expect(voltarDoPix(atual)).toBe("/relatorio");
  });

  it("+N fora dos cálculos", () => {
    expect(textoForaDosCalculos(1)).toBe("+1 fora dos cálculos");
  });
});
