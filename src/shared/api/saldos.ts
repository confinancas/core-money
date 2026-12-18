import { z } from "zod";

// Contrato das contas com saldo (TASK-0225): GET /api/balances e o campo accounts de GET /api/home.

export const ContaComSaldoSchema = z.object({
  id: z.string(),
  bankName: z.string(),
  bankColor: z.string().nullable(),
  connectionLabel: z.string(),
  kind: z.enum(["corrente", "poupanca", "caixinha"]),
  name: z.string(),
  balanceCents: z.number().int(),
  overdraftCents: z.number().int(),
  balanceAt: z.string(),
});

export const RespostaDosSaldosSchema = z.object({ accounts: z.array(ContaComSaldoSchema) });

export type RespostaDosSaldos = z.infer<typeof RespostaDosSaldosSchema>;
