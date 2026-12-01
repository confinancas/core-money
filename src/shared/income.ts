// Renda do ciclo (TASK-0902): conversão do dólar, cotação de referência e a soma da renda do ciclo. Puro.
// Dinheiro em centavos inteiros; reais são sempre reais (o que entrou na conta), dólar é o que está na renda, na moeda
// dela. A cotação é um inteiro × 10.000 (5,4212 vira 54212). Nada passa por parseFloat.

export const FX_ESCALA = 10_000;

// Cotação de uma renda no ciclo: a taxa usada e o dia de referência dela (AAAA-MM-DD).
export type UltimaCotacao = { rateE4: number; rate: string; date: string };

// Dólar em centavos × cotação × 10.000 = reais em centavos, com arredondamento para o centavo mais próximo.
export function usdToBrlCents(usdCents: number, rateE4: number): number {
  if (!Number.isSafeInteger(usdCents) || !Number.isSafeInteger(rateE4)) {
    throw new TypeError("valores em centavos e cotação precisam ser inteiros");
  }
  return Math.round((usdCents * rateE4) / FX_ESCALA);
}

// "5,50" e "5,42": duas casas, arredondadas (a cotação guarda quatro).
export function formatFxRate(rateE4: number): string {
  const centesimos = Math.round(rateE4 / 100);
  const inteiro = Math.floor(centesimos / 100);
  return `${inteiro},${String(centesimos % 100).padStart(2, "0")}`;
}

// "05/10" a partir de AAAA-MM-DD.
export function formatFxDate(data: string): string {
  return `${data.slice(8, 10)}/${data.slice(5, 7)}`;
}

export function ultimaCotacao(rateE4: number, date: string): UltimaCotacao {
  return { rateE4, rate: formatFxRate(rateE4), date };
}

// Dia de referência da cotação de uma renda no ciclo: o recebimento mais antigo do extrato ("o dia em que caiu na
// conta"); sem nenhum, o mais antigo de todos; sem recebimento, não há (ainda não caiu).
export function fxReferenceDate(
  recebimentos: readonly { receivedOn: string; confirmedBy: string }[],
): string | null {
  const doExtrato = recebimentos.filter((recebimento) => recebimento.confirmedBy === "extrato");
  const base = doExtrato.length > 0 ? doExtrato : recebimentos;
  const datas = base.map((recebimento) => recebimento.receivedOn).sort();
  return datas[0] ?? null;
}

// Uma renda no ciclo, já somada no SQL: recebidoCents são os reais que entraram; fxRate é a cotação do ciclo (dos
// recebimentos), nula enquanto a busca não trouxe.
export type RendaNoCiclo = {
  id: string;
  currency: "BRL" | "USD";
  amountCents: number;
  keptUsdIsInvestment: boolean;
  recebidoCents: number;
  recebimentos: number;
  fxRate: number | null;
  // Previsto congelado pela fotografia do ciclo seguinte (TASK-0803); sem ele, vale o cálculo de hoje.
  previstoCongeladoCents?: number;
};

export type ResumoDaRenda = {
  id: string;
  received: boolean;
  // Previsto em reais: o valor da renda em real, ou o dólar convertido pela cotação (nulo sem cotação).
  expectedBrlCents: number | null;
  broughtCents: number;
  keptCents: number;
  fxPending: boolean;
  contribuiCents: number;
};

export type ResumoDoCiclo = {
  fixedIncomes: ResumoDaRenda[];
  brazilSalariesCents: number;
  variableCents: number;
  keptUsdInvestedCents: number;
  totalCents: number;
};

// Renda do ciclo (pura). Real: contribui o trazido. Dólar sem recebimento: contribui 0 e "ainda não caiu". Dólar com
// recebimento e sem cotação: contribui o trazido, com fxPending. Dólar com cotação: contribui o trazido mais o que
// ficou (previsto em reais menos o trazido, nunca negativo, e só se o que fica é Investimento).
export function summarizeCycleIncome(rendas: readonly RendaNoCiclo[], variableCents: number): ResumoDoCiclo {
  const fixedIncomes = rendas.map((renda): ResumoDaRenda => {
    const received = renda.recebimentos > 0;
    const trazido = renda.recebidoCents;

    if (renda.currency === "BRL") {
      return {
        id: renda.id,
        received,
        expectedBrlCents: renda.previstoCongeladoCents ?? renda.amountCents,
        broughtCents: trazido,
        keptCents: 0,
        fxPending: false,
        contribuiCents: trazido,
      };
    }

    if (renda.fxRate === null) {
      return {
        id: renda.id,
        received,
        expectedBrlCents: null,
        broughtCents: received ? trazido : 0,
        keptCents: 0,
        fxPending: received,
        contribuiCents: received ? trazido : 0,
      };
    }

    const previsto = renda.previstoCongeladoCents ?? usdToBrlCents(renda.amountCents, renda.fxRate);
    const ficou = received && renda.keptUsdIsInvestment ? Math.max(0, previsto - trazido) : 0;
    const trazidoNaRenda = received ? trazido : 0;
    return {
      id: renda.id,
      received,
      expectedBrlCents: previsto,
      broughtCents: trazidoNaRenda,
      keptCents: ficou,
      fxPending: false,
      contribuiCents: trazidoNaRenda + ficou,
    };
  });

  const brazilSalariesCents = fixedIncomes.reduce((soma, renda) => soma + renda.broughtCents, 0);
  const keptUsdInvestedCents = fixedIncomes.reduce((soma, renda) => soma + renda.keptCents, 0);
  return {
    fixedIncomes,
    brazilSalariesCents,
    variableCents,
    keptUsdInvestedCents,
    totalCents: brazilSalariesCents + variableCents + keptUsdInvestedCents,
  };
}

// Soma das rendas em dólar convertidas pela própria cotação. Nulo sem rendas em dólar (não há conversão a mostrar), e
// nulo se alguma renda em dólar ainda não tem cotação.
export function usdInBrlCents(
  rendas: readonly { currency: "BRL" | "USD"; amountCents: number; ultima: UltimaCotacao | null }[],
): number | null {
  let total = 0;
  let temDolar = false;
  for (const renda of rendas) {
    if (renda.currency !== "USD") continue;
    temDolar = true;
    if (renda.ultima === null) return null;
    total += usdToBrlCents(renda.amountCents, renda.ultima.rateE4);
  }
  return temDolar ? total : null;
}

// Pix recebido (TASK-0903): as quatro opções da tela e o tipo que cada uma grava em income_kind.
export const INCOME_OPTIONS = {
  salario: { incomeKind: "parte_salario", exigeRenda: true, exigeSubtipo: false },
  variavel: { incomeKind: "variavel", exigeRenda: false, exigeSubtipo: true },
  reembolso: { incomeKind: "reembolso", exigeRenda: false, exigeSubtipo: false },
  transferencia: { incomeKind: "transferencia", exigeRenda: false, exigeSubtipo: false },
} as const;
export type IncomeOption = keyof typeof INCOME_OPTIONS;

export const INCOME_SUBTYPES = ["venda", "rendimento", "cashback", "outro"] as const;

// Classificação de uma entrada, como a tela a mostra. fixedIncomeId só em salario; incomeSubtype só em variavel.
export type ClassificacaoDeEntrada = {
  option: IncomeOption;
  fixedIncomeId: string | null;
  incomeSubtype: string | null;
};

// Entrada da renda do ciclo, já somada no SQL: as rendas (com o recebido) e a variável do ciclo.
export type EntradaDoCiclo = {
  rendas: RendaNoCiclo[];
  variavelCents: number;
};

// Prévia de uma troca de classificação (TASK-0903): tira a contribuição atual da entrada e põe a nova. Pura: quem chama
// soma o resultado com summarizeCycleIncome, a mesma função da renda do ciclo. Parte do salário soma no recebido da
// renda (e conta um recebimento); variável soma na variável; reembolso e transferência não contam.
export function applyClassificationDelta(
  entrada: EntradaDoCiclo,
  atual: ClassificacaoDeEntrada | null,
  nova: ClassificacaoDeEntrada | null,
  amountCents: number,
): EntradaDoCiclo {
  let rendas = entrada.rendas.map((renda) => ({ ...renda }));
  let variavelCents = entrada.variavelCents;

  const ajusta = (classificacao: ClassificacaoDeEntrada | null, sinal: 1 | -1): void => {
    if (classificacao === null) return;
    if (classificacao.option === "salario" && classificacao.fixedIncomeId !== null) {
      const alvo = classificacao.fixedIncomeId;
      rendas = rendas.map((renda) =>
        renda.id === alvo
          ? {
              ...renda,
              recebidoCents: renda.recebidoCents + sinal * amountCents,
              recebimentos: renda.recebimentos + sinal,
            }
          : renda,
      );
    } else if (classificacao.option === "variavel") {
      variavelCents += sinal * amountCents;
    }
  };

  ajusta(atual, -1);
  ajusta(nova, 1);
  return { rendas, variavelCents };
}

// Renda do ciclo como a API devolve (TASK-0902), lida também pela tela Renda (TASK-0904).
export type ReciboDaRenda = {
  id: string;
  receivedOn: string;
  amountCents: number;
  confirmedBy: "extrato" | "regra" | "pessoa";
  manual: boolean;
  transactionId: string | null;
  movement: string | null;
  customName: string | null;
  counterpartyName: string | null;
  cardInstitution: string | null;
};

export type RendaDoCiclo = {
  id: string;
  name: string;
  currency: "BRL" | "USD";
  amountCents: number;
  usualDay: number;
  arrival: string;
  statementText: string | null;
  keptUsdIsInvestment: boolean;
  received: boolean;
  expectedBrlCents: number | null;
  broughtCents: number;
  keptCents: number;
  fx: { rateE4: number; rate: string; date: string } | null;
  fxPending: boolean;
  receipts: ReciboDaRenda[];
};

export type RendaDoCicloResposta = {
  cycleKey: string;
  startsOn: string;
  endsOn: string;
  totalCents: number;
  brazilSalariesCents: number;
  variableCents: number;
  keptUsdInvestedCents: number;
  fixedIncomes: RendaDoCiclo[];
};
