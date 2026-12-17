import { z } from "zod";

// Contrato de GET /api/reports/:cycleKey e /latest (TASK-1001). Centavos inteiros; datas AAAA-MM-DD.

const Centavos = z.number().int();
const Data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Chave = z.string().regex(/^\d{4}-\d{2}$/);
const Tipo = z.enum(["fixos", "conforto", "educacao", "extras", "metas", "prazeres", "investimentos"]);

export const RelatorioDoCicloSchema = z.object({
  cycle: z.object({ key: Chave, startsOn: Data, endsOn: Data }),
  prevCycleKey: Chave.nullable(),
  nextCycleKey: Chave.nullable(),
  totals: z.object({
    incomeCents: Centavos,
    spentCents: Centavos,
    savedCents: Centavos,
    keptUsdCents: Centavos.nullable(),
  }),
  spendTypes: z.array(
    z.object({
      type: Tipo,
      planPct: z.number(),
      amountCents: Centavos,
      realizedPct: z.number().nullable(),
    }),
  ),
  fixedBills: z
    .object({
      projectedCents: Centavos,
      actualCents: Centavos,
      items: z.array(
        z.object({ id: z.string(), name: z.string(), projectedCents: Centavos, actualCents: Centavos }),
      ),
    })
    .nullable(),
  channels: z.object({
    cardCents: Centavos,
    pixCents: Centavos,
    cardPct: z.number().int(),
    pixPct: z.number().int(),
    pixCount: z.number().int(),
  }),
  topPix: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      localDate: Data,
      categoryName: z.string().nullable(),
      amountCents: Centavos,
      cardWouldAccept: z.boolean(),
    }),
  ),
  categories: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      currentCents: Centavos,
      previousCents: Centavos,
      yearAvgCents: Centavos,
      children: z.array(
        z.object({
          id: z.string(),
          name: z.string(),
          currentCents: Centavos,
          previousCents: Centavos,
          shareOfParentPct: z.number().int(),
        }),
      ),
    }),
  ),
  cardsYear: z.object({
    months: z.array(Chave),
    maxCents: Centavos,
    cards: z.array(
      z.object({
        cardId: z.string(),
        label: z.string(),
        totalCents: Centavos,
        byMonth: z.array(Centavos),
      }),
    ),
  }),
  toReviewCount: z.number().int(),
  // Resumo do mês pela IA (TASK-1002); nulo enquanto não há texto validado para o ciclo.
  aiSummary: z.object({ text: z.string(), typesText: z.string() }).nullable(),
});

export type RelatorioDoCiclo = z.infer<typeof RelatorioDoCicloSchema>;
export type TipoDoRelatorio = z.infer<typeof Tipo>;

// Contrato de GET /api/reports/:cycleKey/pix e /latest/pix (TASK-1003): todos os Pix do ciclo, ocultos inclusive.
export const PixDoMesSchema = z.object({
  cycle: z.object({ key: Chave, startsOn: Data, endsOn: Data, closed: z.boolean() }),
  totalCents: Centavos,
  count: z.number().int(),
  cardWouldAcceptCents: Centavos,
  hiddenCount: z.number().int(),
  items: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      localDate: Data,
      categoryName: z.string().nullable(),
      amountCents: Centavos,
      cardWouldAccept: z.boolean(),
      hidden: z.boolean(),
    }),
  ),
});

export type PixDoMes = z.infer<typeof PixDoMesSchema>;

// Contrato de GET /api/reports/:cycleKey/gastos (TASK-0217): os gastos do ciclo (cartão, Pix, boleto, débito), com
// filtros opcionais de tipo, categoria (a mãe inclui as filhas) e cartão ("conta" = fora do cartão), os ciclos vizinhos
// e as opções dos filtros. Sem filtro, o total é o "gastou" do relatório; com o tipo, o número do bloco "Tipos de gasto".
export const TipoDoFiltro = Tipo.exclude(["investimentos"]);
export const CARTAO_CONTA = "conta";
export const GastosSchema = z.object({
  filters: z.object({
    type: TipoDoFiltro.nullable(),
    categoryId: z.string().nullable(),
    cardId: z.string().nullable(),
  }),
  cycle: z.object({ key: Chave, startsOn: Data, endsOn: Data, closed: z.boolean() }),
  prevCycleKey: Chave.nullable(),
  nextCycleKey: Chave.nullable(),
  totalCents: Centavos,
  count: z.number().int(),
  // O mesmo filtro no ano inteiro do ciclo mostrado (os doze ciclos AAAA-01 a AAAA-12).
  year: z.object({ year: z.string(), totalCents: Centavos }),
  items: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      localDate: Data,
      categoryName: z.string().nullable(),
      spendType: TipoDoFiltro,
      channel: z.string(),
      amountCents: Centavos,
      detailPath: z.string(),
    }),
  ),
  options: z.object({
    cards: z.array(z.object({ id: z.string(), label: z.string() })),
    categories: z.array(z.object({ id: z.string(), name: z.string(), parentName: z.string().nullable() })),
  }),
});

export type Gastos = z.infer<typeof GastosSchema>;
export type TipoDoGasto = z.infer<typeof TipoDoFiltro>;
