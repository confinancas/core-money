import { z } from "zod";
import { FORMAS_DE_PAGAMENTO } from "./fixed-bills";

// Contas do mês (TASK-0405): GET /api/cycle/payables, o balanço do ciclo e as ações sobre uma ocorrência de conta fixa.
// Valor sempre em centavos inteiros.

const Forma = z.enum(FORMAS_DE_PAGAMENTO);

export const FaturaPendenteSchema = z.object({
  kind: z.literal("fatura"),
  id: z.string(),
  cardId: z.string(),
  label: z.string(),
  dueOn: z.string().nullable(),
  amountCents: z.number().int(),
});
export const ContaPendenteSchema = z.object({
  kind: z.literal("conta"),
  id: z.string(),
  fixedBillId: z.string(),
  label: z.string(),
  dueOn: z.string().nullable(),
  paymentMethod: Forma,
  amountCents: z.number().int(),
  estimated: z.boolean(),
});
export const FaturaPagaSchema = z.object({
  kind: z.literal("fatura"),
  id: z.string(),
  cardId: z.string(),
  label: z.string(),
  paidOn: z.string(),
  amountCents: z.number().int(),
});
export const ContaPagaSchema = z.object({
  kind: z.literal("conta"),
  id: z.string(),
  fixedBillId: z.string(),
  label: z.string(),
  paidOn: z.string(),
  paymentMethod: Forma,
  matched: z.boolean(),
  amountCents: z.number().int(),
});
export type FaturaPendente = z.infer<typeof FaturaPendenteSchema>;
export type ContaPendente = z.infer<typeof ContaPendenteSchema>;
export type FaturaPaga = z.infer<typeof FaturaPagaSchema>;
export type ContaPaga = z.infer<typeof ContaPagaSchema>;

export const RespostaDasContasSchema = z.object({
  cycle: z.object({ key: z.string(), startsOn: z.string(), endsOn: z.string() }),
  pending: z.array(z.discriminatedUnion("kind", [FaturaPendenteSchema, ContaPendenteSchema])),
  paid: z.array(z.discriminatedUnion("kind", [FaturaPagaSchema, ContaPagaSchema])),
  counts: z.object({ pending: z.number().int(), paid: z.number().int(), total: z.number().int() }),
});
export type RespostaDasContas = z.infer<typeof RespostaDasContasSchema>;

export const RespostaDoBalancoSchema = z.object({ balanceClosedAt: z.string().nullable() });

export const CorpoDePagaSchema = z.object({
  paidOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

export const RespostaDaAcaoSchema = z.object({
  id: z.string(),
  status: z.enum(["pendente", "paga", "dispensada"]),
});

// O que a tela lê de GET /api/cycle/summary (TASK-0804): só o ciclo e o depósito.
export const ResumoDoDepositoSchema = z.object({
  cycle: z.object({ key: z.string(), startsOn: z.string(), endsOn: z.string() }),
  deposit: z
    .object({
      pendingCents: z.number().int(),
      balanceCents: z.number().int(),
      overdraftCents: z.number().int(),
      neededCents: z.number().int(),
      balancesAt: z.string().nullable(),
      balanceBanks: z.array(z.string()),
      balanceClosedAt: z.string().nullable(),
    })
    .nullable(),
});
export type ResumoDoDeposito = z.infer<typeof ResumoDoDepositoSchema>;
