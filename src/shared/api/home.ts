import { z } from "zod";
import { ContaComSaldoSchema } from "./saldos";

// Contrato de GET /api/home (TASK-0401): o que o Início mostra além do resumo do ciclo (TASK-0804) e da fila (TASK-0304).
// Valores em centavos; datas AAAA-MM-DD; instantes em ISO 8601.

const Centavos = z.number().int();
const Data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const ChaveDeCiclo = z.string().regex(/^\d{4}-\d{2}$/);

export const FilhaDaCategoriaSchema = z.object({
  id: z.string(),
  name: z.string(),
  amountCents: Centavos,
});

export const CategoriaDoInicioSchema = z.object({
  id: z.string().nullable(),
  name: z.string(),
  amountCents: Centavos,
  children: z.array(FilhaDaCategoriaSchema),
});

export const RespostaDoInicioSchema = z.object({
  hasBanks: z.boolean(),
  limitSplit: z.object({
    fixos: z.number().int(),
    conforto: z.number().int(),
    educacao: z.number().int(),
    extras: z.number().int(),
    prazeres: z.number().int(),
  }),
  closings: z.array(z.object({ cardId: z.string(), label: z.string(), closesOn: Data })),
  categories: z.array(CategoriaDoInicioSchema),
  insight: z.object({ text: z.string(), localDate: Data, alert: z.boolean() }).nullable(),
  lastSync: z.object({ at: z.string(), banks: z.array(z.string()) }).nullable(),
  failedBanks: z.array(z.object({ id: z.string(), name: z.string() })),
  nextCycle: z.object({
    key: ChaveDeCiclo,
    startsOn: Data,
    endsOn: Data,
    committedCents: Centavos,
  }),
  // Contas com saldo (TASK-0225): o Início soma e sugere as transferências.
  accounts: z.array(ContaComSaldoSchema),
});

export type RespostaDoInicio = z.infer<typeof RespostaDoInicioSchema>;
export type CategoriaDoInicio = z.infer<typeof CategoriaDoInicioSchema>;
