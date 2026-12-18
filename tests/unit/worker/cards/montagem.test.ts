import { describe, expect, it } from "vitest";
import {
  type FaturaDoBanco,
  faturaAtual,
  mediaDasSeis,
  melhorDia,
  montarSerie,
  rotuloDoCartao,
  selo,
  totalDaNovaAberta,
  valoresDaFatura,
} from "../../../../src/worker/cards/montagem";

// Valores de uma fatura sem antecipação: o gasto é o próprio total.
const v = (totalCents: number) => ({ totalCents, spentCents: totalCents, advancedCents: 0 });

const cicloDe = (data: string): string => data.slice(0, 7);

const fatura = (
  id: string,
  closesOn: string,
  status: string,
  extra: Partial<FaturaDoBanco> = {},
): FaturaDoBanco => ({
  id,
  cardId: "c1",
  closesOn,
  dueOn: extra.dueOn ?? null,
  status,
  paidOn: extra.paidOn ?? null,
  cycleKey: extra.cycleKey ?? null,
});

describe("montarSerie", () => {
  it("ignora as faturas futuras gravadas pelo banco: a projeção é a fonte das futuras", () => {
    const serie = montarSerie(
      [fatura("aberta", "2026-11-03", "aberta"), fatura("banco-futura", "2026-12-03", "futura")],
      new Map([["banco-futura", v(99_900)]]),
      [],
      cicloDe,
    );
    expect(serie.faturas.map((f) => f.billId)).toEqual(["aberta"]);
    expect(serie.futurasCents).toBe(0);
  });

  it("parcela que o banco já mandou vale o valor dele; a projeção só completa as que faltam", () => {
    const parcela = (name: string, installmentNumber: number, amountCents: number) => ({
      name,
      installmentNumber,
      installmentTotal: 3,
      amountCents,
      hidden: false,
      key: name,
      closesOn: "2026-12-08",
    });
    const serie = montarSerie(
      [fatura("aberta", "2026-12-08", "aberta"), fatura("banco-jan", "2027-01-08", "futura")],
      // O banco pôs o resto na primeira parcela (411,18) e mandou a segunda (411,16); a outra loja não veio. O total
      // da futura do banco (com uma compra à vista, 999,00) não entra: só a parcela que casou.
      new Map([["banco-jan", v(41_116 + 99_900)]]),
      [parcela("[TEST] Loja", 1, -41_118), parcela("[TEST] Outra", 1, -10_000)],
      cicloDe,
      [
        {
          closesOn: "2027-01-08",
          installmentNumber: 2,
          installmentTotal: 3,
          key: "[TEST] Loja",
          amountCents: 41_116,
        },
      ],
    );
    const futuras = serie.faturas.filter((f) => f.status === "futura");
    expect(futuras.map((f) => f.totalCents)).toEqual([41_116 + 10_000, 41_118 + 10_000]);
    expect(futuras[0]?.futureItems.map((item) => item.name)).toEqual(["[TEST] Loja", "[TEST] Outra"]);
  });

  it("duas compras na mesma loja com a mesma parcela: cada uma leva o valor mandado mais perto do dela", () => {
    const parcela = (amountCents: number) => ({
      name: "[TEST] Clínica",
      installmentNumber: 9,
      installmentTotal: 10,
      amountCents,
      hidden: false,
      key: "[TEST] Clínica",
      closesOn: "2026-12-08",
    });
    const mandada = (amountCents: number) => ({
      closesOn: "2027-01-08",
      installmentNumber: 10,
      installmentTotal: 10,
      key: "[TEST] Clínica",
      amountCents,
    });
    const serie = montarSerie(
      [fatura("aberta", "2026-12-08", "aberta")],
      new Map(),
      [parcela(-19_000), parcela(-17_500)],
      cicloDe,
      [mandada(17_501), mandada(19_002)],
    );
    expect(serie.futurasCents).toBe(19_002 + 17_501);
  });

  it("compra que o banco parou de mandar na última real segue nas faturas seguintes: fechada sintética, aberta e futuras", () => {
    const parcela = (
      closesOn: string,
      installmentNumber: number,
      installmentTotal: number,
      amountCents: number,
    ) => ({
      name: "[TEST] Loja",
      installmentNumber,
      installmentTotal,
      amountCents,
      hidden: false,
      key: "[TEST] Loja",
      closesOn,
    });
    const serie = montarSerie(
      [
        fatura("real-nov", "2026-11-09", "paga"),
        fatura("sint:c:2026-12-09", "2026-12-09", "fechada"),
        fatura("sint:c:2027-01-09", "2027-01-09", "aberta"),
      ],
      new Map([
        ["real-nov", v(70_210)],
        ["sint:c:2026-12-09", v(27_322)],
        ["sint:c:2027-01-09", v(18_340)],
      ]),
      [
        // A compra antiga só veio na real de novembro (13 de 24), e não nas seguintes.
        parcela("2026-11-09", 13, 24, -21_550),
        // A que vem todo mês não se repete: a última aparição é a da aberta.
        parcela("2026-11-09", 8, 10, -1_000),
        parcela("2027-01-09", 10, 10, -1_000),
      ],
      cicloDe,
    );
    const porFechamento = new Map(serie.faturas.map((f) => [f.closesOn, f]));
    expect(porFechamento.get("2026-11-09")?.totalCents).toBe(70_210);
    expect(porFechamento.get("2026-12-09")?.totalCents).toBe(27_322 + 21_550);
    expect(porFechamento.get("2026-12-09")?.spentCents).toBe(27_322 + 21_550);
    expect(porFechamento.get("2027-01-09")?.totalCents).toBe(18_340 + 21_550);
    const futuras = serie.faturas.filter((f) => f.status === "futura");
    expect(futuras).toHaveLength(9);
    expect(futuras[0]?.futureItems).toEqual([{ name: "[TEST] Loja", installment: 16, of: 24 }]);
    expect(futuras.every((f) => f.totalCents === 21_550)).toBe(true);
  });

  it("série que parou e acabou antes da base: só as parcelas que faltavam, nenhuma futura", () => {
    const serie = montarSerie(
      [fatura("real-nov", "2026-11-09", "paga"), fatura("sint:c:2027-01-09", "2027-01-09", "aberta")],
      new Map([["sint:c:2027-01-09", v(0)]]),
      [
        {
          name: "[TEST] Loja",
          installmentNumber: 11,
          installmentTotal: 12,
          amountCents: -5_000,
          hidden: false,
          key: "[TEST] Loja",
          closesOn: "2026-11-09",
        },
      ],
      cicloDe,
    );
    // A 12 cairia em dezembro, que não tem fatura: a aberta de janeiro não recebe a 13, que não existe.
    expect(serie.faturas.find((f) => f.status === "aberta")?.totalCents).toBe(0);
    expect(serie.futurasCents).toBe(0);
  });

  it("a chave do ciclo vem da fatura; sem ela, do calendário (cicloDe)", () => {
    const serie = montarSerie(
      [fatura("a", "2026-10-03", "paga", { cycleKey: "2026-09" }), fatura("b", "2026-11-03", "aberta")],
      new Map(),
      [],
      cicloDe,
    );
    expect(serie.faturas.map((f) => f.cycleKey)).toEqual(["2026-09", "2026-11"]);
  });
});

describe("vencimento estimado da aberta", () => {
  it("sem vencimento, a aberta usa o intervalo da última fatura, e o nome não repete o da fechada", () => {
    const serie = montarSerie(
      [fatura("f", "2026-11-28", "fechada", { dueOn: "2026-12-05" }), fatura("a", "2026-12-28", "aberta")],
      new Map(),
      [],
      cicloDe,
    );
    const aberta = serie.faturas.find((f) => f.billId === "a");
    expect(aberta?.dueOn).toBe("2027-01-05");
  });

  it("vencimento no começo do mês, depois de um mês curto, continua no mês seguinte ao fechamento", () => {
    const serie = montarSerie(
      [fatura("f", "2027-02-24", "fechada", { dueOn: "2027-03-01" }), fatura("a", "2027-03-24", "aberta")],
      new Map(),
      [],
      cicloDe,
    );
    expect(serie.faturas.find((f) => f.billId === "a")?.dueOn).toBe("2027-04-01");
  });

  it("sem nenhuma fatura com vencimento, a aberta continua sem", () => {
    const serie = montarSerie([fatura("a", "2026-12-28", "aberta")], new Map(), [], cicloDe);
    expect(serie.faturas[0]?.dueOn).toBeNull();
  });
});

describe("selo e fatura do topo", () => {
  it("fechada a pagar: o selo é vence e o topo é a fechada, com a nova aberta à parte", () => {
    const serie = montarSerie(
      [
        fatura("f", "2026-10-06", "fechada", { dueOn: "2026-11-14" }),
        fatura("a", "2026-11-06", "aberta", { dueOn: "2026-12-14" }),
      ],
      new Map([
        ["f", v(198_000)],
        ["a", v(41_000)],
      ]),
      [],
      cicloDe,
    );
    expect(selo(serie)).toEqual({ kind: "vence", dueOn: "2026-11-14" });
    expect(faturaAtual(serie)).toMatchObject({ state: "fechada", billId: "f", totalCents: 198_000 });
    expect(totalDaNovaAberta(serie)).toBe(41_000);
  });

  it("sem fechada a pagar: o topo é a aberta, sem total da nova aberta, e o selo é a última paga, com o mês do vencimento", () => {
    const serie = montarSerie(
      [
        fatura("p1", "2026-08-03", "paga", { cycleKey: "2026-08" }),
        fatura("p2", "2026-09-03", "paga", { cycleKey: "2026-09", dueOn: "2026-10-10" }),
        fatura("a", "2026-11-03", "aberta"),
      ],
      new Map(),
      [],
      cicloDe,
    );
    expect(faturaAtual(serie)).toMatchObject({ state: "aberta", billId: "a" });
    expect(totalDaNovaAberta(serie)).toBeNull();
    expect(selo(serie)).toEqual({ kind: "paga", mes: "2026-10" });
  });

  it("fechada velha que ficou sem pagamento, com outra paga depois dela, não é a pagar (TASK-0224)", () => {
    const serie = montarSerie(
      [
        fatura("velha", "2026-01-10", "fechada", { dueOn: "2026-01-19" }),
        fatura("p", "2026-10-10", "paga", { dueOn: "2026-10-17" }),
        fatura("a", "2026-11-10", "aberta", { dueOn: "2026-11-17" }),
      ],
      new Map(),
      [],
      cicloDe,
    );
    expect(faturaAtual(serie)).toMatchObject({ state: "aberta", billId: "a" });
    expect(selo(serie)).toEqual({ kind: "paga", mes: "2026-10" });
  });

  it("sintética fechada mais nova que a última do banco segue a pagar", () => {
    const serie = montarSerie(
      [fatura("p", "2026-10-10", "paga"), fatura("sint:k:2026-11-10", "2026-11-10", "fechada")],
      new Map(),
      [],
      cicloDe,
    );
    expect(faturaAtual(serie)).toMatchObject({ state: "fechada", billId: "sint:k:2026-11-10" });
  });

  it("fechada a pagar sem vencimento não tem selo", () => {
    const serie = montarSerie([fatura("f", "2026-10-06", "fechada")], new Map(), [], cicloDe);
    expect(selo(serie)).toBeNull();
  });

  it("sem nenhuma fatura, não há topo nem selo", () => {
    const serie = montarSerie([], new Map(), [], cicloDe);
    expect(faturaAtual(serie)).toBeNull();
    expect(selo(serie)).toBeNull();
  });
});

describe("mediaDasSeis", () => {
  it("usa só as seis últimas paga ou fechada, e conta quantas entraram", () => {
    const faturas = [1, 2, 3, 4, 5, 6, 7].map((mes) =>
      fatura(`m${mes}`, `2026-${String(mes).padStart(2, "0")}-03`, "paga", {
        cycleKey: `2026-${String(mes).padStart(2, "0")}`,
      }),
    );
    const totais = new Map(faturas.map((f, i) => [f.id, v((i + 1) * 100_000)]));
    const serie = montarSerie(faturas, totais, [], cicloDe);
    // Meses 2 a 7: (2+3+4+5+6+7) × 100.000 / 6 = 450.000.
    expect(mediaDasSeis(serie)).toEqual({ avgCents: 450_000, meses: 6 });
  });

  it("arredonda e não conta a aberta", () => {
    const serie = montarSerie(
      [fatura("p", "2026-10-03", "paga"), fatura("a", "2026-11-03", "aberta")],
      new Map([
        ["p", v(100_001)],
        ["a", v(900_000)],
      ]),
      [],
      cicloDe,
    );
    expect(mediaDasSeis(serie)).toEqual({ avgCents: 100_001, meses: 1 });
  });

  it("sem fatura paga ou fechada, zero", () => {
    expect(mediaDasSeis(montarSerie([fatura("a", "2026-11-03", "aberta")], new Map(), [], cicloDe))).toEqual({
      avgCents: 0,
      meses: 0,
    });
  });
});

describe("melhorDia", () => {
  const aberta = (closesOn: string) =>
    montarSerie([fatura("a", closesOn, "aberta")], new Map(), [], cicloDe).aberta;

  it("sem best_day, o dia seguinte ao fechamento", () => {
    expect(melhorDia(null, aberta("2026-11-03"))).toBe("2026-11-04");
  });

  it("best_day igual ao dia do fechamento vai para o mês seguinte", () => {
    expect(melhorDia(3, aberta("2026-11-03"))).toBe("2026-12-03");
  });

  it("best_day depois do fechamento fica no mesmo mês", () => {
    expect(melhorDia(4, aberta("2026-11-03"))).toBe("2026-11-04");
    expect(melhorDia(20, aberta("2026-11-03"))).toBe("2026-11-20");
  });

  it("o mês seguinte prende o dia no último do mês", () => {
    expect(melhorDia(31, aberta("2026-11-03"))).toBe("2026-11-30");
    expect(melhorDia(31, aberta("2026-12-03"))).toBe("2026-12-31");
  });

  it("virada de ano: dezembro com best_day antes do fechamento vai para janeiro", () => {
    expect(melhorDia(1, aberta("2026-12-03"))).toBe("2027-01-01");
  });

  it("sem fatura aberta, não há melhor dia", () => {
    expect(melhorDia(5, null)).toBeNull();
  });
});

describe("rotuloDoCartao", () => {
  it("só o banco, e com o final quando o banco se repete no lar", () => {
    expect(rotuloDoCartao("Nubank", "4417", false)).toBe("Nubank");
    expect(rotuloDoCartao("Nubank", "4417", true)).toBe("Nubank · final 4417");
  });
});

describe("valoresDaFatura", () => {
  const partes = {
    id: "b1",
    status: "paga",
    bancoCents: 318_640 as number | null,
    itensCents: 280_738,
    ocultasCents: 0,
    pagosCents: 0,
    saldoAnteriorCents: null as number | null,
  };

  it("paga real: a fatura é o total do banco, e o gasto volta o que foi pago antes do fechamento", () => {
    // Fatura anterior de 1.000,00 paga no ciclo, mais 2.000,00 antecipados; o banco fecha em 500,00.
    expect(
      valoresDaFatura({
        ...partes,
        bancoCents: 50_000,
        itensCents: 250_000,
        pagosCents: 300_000,
        saldoAnteriorCents: 100_000,
      }),
    ).toEqual({ totalCents: 50_000, spentCents: 250_000, advancedCents: 200_000 });
  });

  it("parcelas que o banco não mandou entram no gasto pelo total do banco", () => {
    expect(valoresDaFatura({ ...partes, pagosCents: 702_150, saldoAnteriorCents: 702_150 })).toEqual({
      totalCents: 318_640,
      spentCents: 318_640,
      advancedCents: 0,
    });
  });

  it("sem fatura anterior, o gasto é o total do banco menos as ocultas, nunca abaixo das compras", () => {
    expect(valoresDaFatura({ ...partes, ocultasCents: 10_000 })).toEqual({
      totalCents: 318_640,
      spentCents: 308_640,
      advancedCents: 0,
    });
    expect(valoresDaFatura({ ...partes, bancoCents: 3_500 })).toEqual({
      totalCents: 3_500,
      spentCents: 280_738,
      advancedCents: 0,
    });
  });

  it("aberta: fatura e gasto são as compras, com o antecipado além do saldo anterior", () => {
    expect(
      valoresDaFatura({
        ...partes,
        status: "aberta",
        bancoCents: 999_999,
        pagosCents: 150_000,
        saldoAnteriorCents: 100_000,
      }),
    ).toEqual({ totalCents: 280_738, spentCents: 280_738, advancedCents: 50_000 });
  });

  it("sintética ou sem total do banco: as compras, sem antecipado", () => {
    const esperado = { totalCents: 280_738, spentCents: 280_738, advancedCents: 0 };
    expect(valoresDaFatura({ ...partes, id: "sint:c:2026-09-03", status: "fechada" })).toEqual(esperado);
    expect(valoresDaFatura({ ...partes, bancoCents: null, pagosCents: 9, saldoAnteriorCents: 1 })).toEqual(
      esperado,
    );
  });
});
