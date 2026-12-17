import { z } from "zod";
import { isYmd } from "../cycle";
import { VALOR_MAXIMO_EM_CENTAVOS } from "./fixed-bills";
import { NOME_PROPRIO_MAXIMO } from "./transactions";

// Despesa lançada à mão (TASK-0223): POST /api/transactions. O que o banco não conta, como um imposto pago por uma conta
// que não está ligada. fixedIncomeId: a renda em dólar de onde o dinheiro saiu, ou nulo.

// O nome que aparece no lugar do banco.
export const BANCO_MANUAL = "Lançada à mão";

export const CorpoDaDespesaSchema = z.strictObject({
  description: z
    .string()
    .trim()
    .min(1, "Diga o que foi.")
    .max(NOME_PROPRIO_MAXIMO, `Use até ${NOME_PROPRIO_MAXIMO} caracteres.`),
  amountCents: z
    .number("Informe quanto foi.")
    .int("Informe quanto foi.")
    .min(1, "Informe quanto foi.")
    .max(VALOR_MAXIMO_EM_CENTAVOS, "O valor máximo é R$ 1.000.000,00."),
  date: z.string().refine(isYmd, "Escolha o dia."),
  categoryId: z.string().min(1, "Escolha a categoria."),
  fixedIncomeId: z.string().min(1).nullable(),
});

export type CorpoDaDespesa = z.infer<typeof CorpoDaDespesaSchema>;
export type DespesaLancada = { id: string; cycleKey: string };

// Do dia 1º de janeiro do ano passado até hoje.
export const primeiroDiaDaDespesa = (hoje: string): string => `${Number(hoje.slice(0, 4)) - 1}-01-01`;
