import { z } from "zod";
import { TIPOS_DE_GASTO } from "./transactions";

// Contas fixas (TASK-0406): contrato das rotas /api/fixed-bills, PUT /api/transactions/:id/fixed-bill e
// GET /api/cycle/payments. Valor sempre em centavos inteiros.

export const FORMAS_DE_PAGAMENTO = ["boleto", "pix", "debito", "cartao"] as const;
export const VALOR_MAXIMO_EM_CENTAVOS = 100_000_000;

const ContaFixaSchema = z.object({
  id: z.string(),
  name: z.string(),
  amountCents: z.number().int(),
  dueDay: z.number().int().nullable(),
  paymentMethod: z.enum(FORMAS_DE_PAGAMENTO),
  source: z.enum(["marcada", "manual"]),
  matchLabel: z.string().nullable(),
  category: z.object({ id: z.string(), name: z.string() }).nullable(),
  spendType: z.enum(TIPOS_DE_GASTO).nullable(),
  remind3Days: z.boolean(),
});
export type ContaFixa = z.infer<typeof ContaFixaSchema>;

export const RespostaDaListaSchema = z.object({ fixedBills: z.array(ContaFixaSchema) });
export const RespostaDaContaSchema = z.object({ fixedBill: ContaFixaSchema });
export const RespostaDeContaCriadaSchema = z.object({
  fixedBill: ContaFixaSchema,
  occurrence: z.object({
    cycleKey: z.string(),
    dueOn: z.string().nullable(),
    expectedCents: z.number().int(),
    status: z.enum(["pendente", "paga", "dispensada"]),
  }),
});

export const RespostaDaMarcaSchema = z.object({
  fixedBill: z.object({ id: z.string(), name: z.string() }).nullable(),
  alsoLinked: z.number().int(),
});
export type RespostaDaMarca = z.infer<typeof RespostaDaMarcaSchema>;

export const PagamentoDoCicloSchema = z.object({
  transactionId: z.string(),
  title: z.string(),
  movement: z.string(),
  localDate: z.string(),
  institutionName: z.string().nullable(),
  amountCents: z.number().int(),
  fixedBill: z.object({ id: z.string(), name: z.string() }).nullable(),
  isCardPayment: z.boolean(),
  detailPath: z.string(),
});
export type PagamentoDoCiclo = z.infer<typeof PagamentoDoCicloSchema>;

export const RespostaDosPagamentosSchema = z.object({
  items: z.array(PagamentoDoCicloSchema),
  nextCursor: z.string().nullable(),
});
export type RespostaDosPagamentos = z.infer<typeof RespostaDosPagamentosSchema>;

// Corpo do PUT /api/transactions/:id/fixed-bill: "nova" cria a conta, um id liga a uma existente, null desliga.
export const CorpoDaMarcaSchema = z.strictObject({
  fixedBillId: z.string().min(1).nullable(),
  scope: z.enum(["transacao", "conta"]).optional(),
});

export type CorpoDaConta = {
  name: string;
  amountCents: number;
  dueDay: number | null;
  paymentMethod: (typeof FORMAS_DE_PAGAMENTO)[number];
  categoryId: string | null;
  spendType: (typeof TIPOS_DE_GASTO)[number] | null;
  remind3Days: boolean;
};

export type ErroDeCampo = { field: keyof CorpoDaConta; message: string };

// Valida o corpo do POST (completo) ou do PATCH (parcial, sobre a conta atual). Devolve o primeiro campo inválido, com o
// texto que a tela mostra. No cartão: sem vencimento e sem aviso; Metas e Investimentos não valem.
export function validarCorpoDaConta(
  bruto: unknown,
  atual: CorpoDaConta | null,
): { ok: true; dados: CorpoDaConta } | { ok: false; erro: ErroDeCampo } {
  const corpo = (typeof bruto === "object" && bruto !== null ? bruto : {}) as Record<string, unknown>;
  const pega = <K extends keyof CorpoDaConta>(campo: K, padrao: CorpoDaConta[K]): unknown =>
    campo in corpo ? corpo[campo] : (atual?.[campo] ?? padrao);
  const falha = (field: keyof CorpoDaConta, message: string) => ({
    ok: false as const,
    erro: { field, message },
  });

  const nome = pega("name", "");
  if (typeof nome !== "string" || nome.trim().length < 1 || nome.trim().length > 60)
    return falha("name", "Dê um nome para a conta.");
  const valor = pega("amountCents", 0);
  if (typeof valor !== "number" || !Number.isInteger(valor) || valor < 1 || valor > VALOR_MAXIMO_EM_CENTAVOS)
    return falha("amountCents", "Informe o valor.");
  const forma = pega("paymentMethod", "boleto");
  if (typeof forma !== "string" || !(FORMAS_DE_PAGAMENTO as readonly string[]).includes(forma))
    return falha("paymentMethod", "Escolha como você paga.");
  const noCartao = forma === "cartao";
  const dia = "dueDay" in corpo ? corpo.dueDay : noCartao ? null : (atual?.dueDay ?? undefined);
  if (
    noCartao
      ? dia !== null && dia !== undefined
      : typeof dia !== "number" || !Number.isInteger(dia) || dia < 1 || dia > 31
  )
    return falha("dueDay", "Informe um dia de 1 a 31.");
  const tipo = pega("spendType", null);
  if (
    tipo !== null &&
    (typeof tipo !== "string" ||
      !(TIPOS_DE_GASTO as readonly string[]).includes(tipo) ||
      (noCartao && (tipo === "metas" || tipo === "investimentos")))
  )
    return falha("spendType", "Escolha um tipo de gasto.");
  const categoria = pega("categoryId", null);
  if (categoria !== null && (typeof categoria !== "string" || categoria === ""))
    return falha("categoryId", "Escolha uma categoria.");
  const aviso = pega("remind3Days", true);
  if (typeof aviso !== "boolean") return falha("remind3Days", "Escolha se quer o aviso.");

  return {
    ok: true,
    dados: {
      name: nome.trim(),
      amountCents: valor,
      dueDay: noCartao ? null : (dia as number),
      paymentMethod: forma as CorpoDaConta["paymentMethod"],
      categoryId: categoria as string | null,
      spendType: tipo as CorpoDaConta["spendType"],
      remind3Days: noCartao ? false : aviso,
    },
  };
}
