// Renda do ciclo (TASK-0902): conversão do dólar, cotação de referência e a soma da renda do ciclo. Puro.
// Dinheiro em centavos inteiros; reais são sempre reais (o que entrou na conta), dólar é o que está na renda, na moeda
// dela. A cotação é um inteiro × 10.000 (5,4212 vira 54212). Nada passa por parseFloat.

import { divRound } from "./cycle-math";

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

// Base do limite (TASK-0219): só as rendas fixas, sem os extras, cada uma pela conta que o casal escolheu para ela.
export const LIMIT_BASES = ["ultimo", "media3", "media12"] as const;
export type LimitBasis = (typeof LIMIT_BASES)[number];
export const CICLOS_DA_BASE: Record<LimitBasis, number> = { ultimo: 1, media3: 3, media12: 12 };

// Média dos últimos ciclos, do mais antigo ao mais novo; nulo é ciclo sem recebimento. Conta desde o primeiro
// recebimento (renda nova não divide por ciclos em que não existia); depois dele, ciclo vazio vale zero.
export function mediaDosCiclos(porCiclo: readonly (number | null)[], ciclos: number): number {
  const primeiro = porCiclo.findIndex((cents) => cents !== null);
  if (primeiro < 0) return 0;
  const janela = porCiclo.slice(primeiro).slice(-ciclos);
  return divRound(
    janela.reduce<number>((soma, cents) => soma + (cents ?? 0), 0),
    janela.length,
  );
}

// Veio bem acima do normal: mais de 30% sobre a mediana dos ciclos anteriores que receberam (pelo menos três).
export function acimaDoNormal(cents: number, porCiclo: readonly (number | null)[]): boolean {
  const recebidos = porCiclo.filter((valor): valor is number => valor !== null).sort((a, b) => a - b);
  const mediana = recebidos[Math.floor((recebidos.length - 1) / 2)] ?? 0;
  return recebidos.length >= 3 && cents * 10 > mediana * 13;
}

// Uma renda no ciclo, já somada no SQL: recebidoCents são os reais que entraram, sem a parte extra; fxRate é a cotação do ciclo (dos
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
  // Despesas do ciclo pagas direto desta renda, em dólar, antes de o dinheiro chegar às contas do casal (TASK-0223).
  pagoCents?: number;
};

export type ResumoDaRenda = {
  id: string;
  received: boolean;
  // Previsto em reais: o valor da renda em real, ou o dólar convertido pela cotação (nulo sem cotação).
  expectedBrlCents: number | null;
  broughtCents: number;
  keptCents: number;
  // A parte do previsto que pagou despesas. Conta na renda do ciclo, mas não é dinheiro guardado nem base do limite.
  paidCents: number;
  fxPending: boolean;
  contribuiCents: number;
};

export type ResumoDoCiclo = {
  fixedIncomes: ResumoDaRenda[];
  brazilSalariesCents: number;
  variableCents: number;
  keptUsdInvestedCents: number;
  paidFromUsdCents: number;
  totalCents: number;
};

// Renda do ciclo (pura). Real: contribui o trazido. Dólar sem recebimento: contribui 0 e "ainda não caiu". Dólar com
// recebimento e sem cotação: contribui o trazido, com fxPending. Dólar com cotação: contribui o trazido mais o que
// ficou (previsto em reais menos o trazido e menos o que pagou despesas, nunca negativo, e só se o que fica é
// Investimento).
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
        paidCents: 0,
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
        paidCents: 0,
        fxPending: received,
        contribuiCents: received ? trazido : 0,
      };
    }

    const previsto = renda.previstoCongeladoCents ?? usdToBrlCents(renda.amountCents, renda.fxRate);
    const fora = received ? Math.max(0, previsto - trazido) : 0;
    const pago = Math.min(fora, renda.pagoCents ?? 0);
    const ficou = renda.keptUsdIsInvestment ? fora - pago : 0;
    const trazidoNaRenda = received ? trazido : 0;
    return {
      id: renda.id,
      received,
      expectedBrlCents: previsto,
      broughtCents: trazidoNaRenda,
      keptCents: ficou,
      paidCents: pago,
      fxPending: false,
      contribuiCents: trazidoNaRenda + ficou,
    };
  });

  const brazilSalariesCents = fixedIncomes.reduce((soma, renda) => soma + renda.broughtCents, 0);
  const keptUsdInvestedCents = fixedIncomes.reduce((soma, renda) => soma + renda.keptCents, 0);
  const paidFromUsdCents = fixedIncomes.reduce((soma, renda) => soma + renda.paidCents, 0);
  return {
    fixedIncomes,
    brazilSalariesCents,
    variableCents,
    keptUsdInvestedCents,
    paidFromUsdCents,
    totalCents: brazilSalariesCents + variableCents + keptUsdInvestedCents + paidFromUsdCents,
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

export const INCOME_SUBTYPES = [
  "venda",
  "rendimento",
  "cashback",
  "decimo_terceiro",
  "plr",
  "outro",
] as const;

export const INCOME_SUBTYPE_LABELS: Record<string, string> = {
  venda: "Venda",
  rendimento: "Rendimento",
  cashback: "Cashback",
  decimo_terceiro: "13º",
  plr: "PLR",
  outro: "Outro",
};

// Classificação de uma entrada, como a tela a mostra. fixedIncomeId e extraCents só em salario; incomeSubtype só em
// variavel. extraCents é a parte do valor que é 13º, PLR ou outro extra.
export type ClassificacaoDeEntrada = {
  option: IncomeOption;
  fixedIncomeId: string | null;
  incomeSubtype: string | null;
  extraCents?: number;
};

// Entrada da renda do ciclo, já somada no SQL: as rendas (com o recebido) e a variável do ciclo.
export type EntradaDoCiclo = {
  rendas: RendaNoCiclo[];
  variavelCents: number;
};

// Prévia de uma troca de classificação (TASK-0903): tira a contribuição atual da entrada e põe a nova. Pura: quem chama
// soma o resultado com summarizeCycleIncome, a mesma função da renda do ciclo. Parte do salário soma no recebido da
// renda (e conta um recebimento), e o extra dela, na variável; variável soma na variável; reembolso e transferência não
// contam.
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
      const extra = classificacao.extraCents ?? 0;
      variavelCents += sinal * extra;
      rendas = rendas.map((renda) =>
        renda.id === alvo
          ? {
              ...renda,
              recebidoCents: renda.recebidoCents + sinal * (amountCents - extra),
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
  // O valor inteiro que entrou; extraCents é a parte dele que é 13º, PLR ou outro extra.
  amountCents: number;
  extraCents: number;
  confirmedBy: "extrato" | "regra" | "pessoa";
  manual: boolean;
  transactionId: string | null;
  movement: string | null;
  customName: string | null;
  counterpartyName: string | null;
  originalDescription: string | null;
  cardInstitution: string | null;
};

// O que a renda vale no limite do ciclo mostrado, pelos ciclos anteriores (TASK-0219).
export type LimiteDaRenda = {
  basis: LimitBasis;
  baseCents: number;
  average12Cents: number;
  aboveUsual: boolean;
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
  // Tudo o que foi lançado como pago direto desta renda no ciclo.
  paidCents: number;
  fx: { rateE4: number; rate: string; date: string } | null;
  fxPending: boolean;
  receipts: ReciboDaRenda[];
  // Só em GET /api/cycle/income.
  limit?: LimiteDaRenda;
};

export type RendaDoCicloResposta = {
  cycleKey: string;
  startsOn: string;
  endsOn: string;
  totalCents: number;
  brazilSalariesCents: number;
  variableCents: number;
  keptUsdInvestedCents: number;
  paidFromUsdCents: number;
  fixedIncomes: RendaDoCiclo[];
  // Só em GET /api/cycle/income: os ciclos vizinhos (o seguinte, até o de hoje).
  prevCycleKey?: string | null;
  nextCycleKey?: string | null;
};
