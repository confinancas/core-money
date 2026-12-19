import type { Context } from "hono";
import { Hono } from "hono";
import { CorpoDaDespesaSchema } from "../../shared/api/manual-expenses";
import {
  CorpoDoCardPaymentSchema,
  CorpoDoPatchSchema,
  NOME_PROPRIO_MAXIMO,
} from "../../shared/api/transactions";
import type { AppEnv } from "../env";
import { getSession, requireHousehold, type SessionResolver } from "../household/context";
import { apiError } from "../http/errors";
import { marcarPagamentoDeCartao } from "../transactions/card-payment";
import { getTransactionDetail, patchTransaction } from "../transactions/detail";
import { apagarDespesa, lancarDespesa } from "../transactions/manual";

// Compra (TASK-0403): GET /api/transactions/:id e PATCH /api/transactions/:id. Sessão obrigatória, e tudo do lar da
// sessão: transação de outro lar responde 404, como uma que não existe. Montada em /api/transactions, junto das rotas
// de categorização (TASK-0302), que não têm id em comum com estas.

const dadosInvalidos = (c: Context<AppEnv>) => apiError(c, 400, "dados_invalidos", "Dados inválidos.");

export function transacoesDetalheRoutes(
  resolveSession: SessionResolver,
  agora: () => Date = () => new Date(),
): Hono<AppEnv> {
  const rotas = new Hono<AppEnv>();
  rotas.use(requireHousehold(resolveSession));

  // Despesa lançada à mão (TASK-0223).
  rotas.post("/", async (c) => {
    const { householdId, memberId } = getSession(c);
    let bruto: unknown;
    try {
      bruto = await c.req.json();
    } catch {
      return dadosInvalidos(c);
    }
    const corpo = CorpoDaDespesaSchema.safeParse(bruto);
    if (!corpo.success) {
      const fields = Object.fromEntries(
        corpo.error.issues.map((erro) => [String(erro.path[0] ?? "corpo"), erro.message]),
      );
      return apiError(c, 422, "validacao", undefined, { fields });
    }
    const resultado = await lancarDespesa(c.var.db, householdId, memberId, corpo.data, agora());
    if (!resultado.ok) return apiError(c, 422, "validacao", undefined, { fields: resultado.fields });
    return c.json(resultado.despesa, 201);
  });

  rotas.delete("/:id", async (c) => {
    const { householdId } = getSession(c);
    const apagou = await apagarDespesa(c.var.db, householdId, c.req.param("id"), agora());
    return apagou ? c.body(null, 204) : apiError(c, 404, "not_found", "Despesa não encontrada.");
  });

  rotas.get("/:id", async (c) => {
    const { householdId } = getSession(c);
    const detalhe = await getTransactionDetail(c.var.db, householdId, c.req.param("id"));
    if (detalhe === null) return apiError(c, 404, "not_found", "Transação não encontrada.");
    return c.json(detalhe, 200);
  });

  rotas.patch("/:id", async (c) => {
    const { householdId } = getSession(c);
    let bruto: unknown;
    try {
      bruto = await c.req.json();
    } catch {
      return dadosInvalidos(c);
    }
    // Nome com mais de 80 caracteres depois do trim: 422 com a mensagem da spec (o schema também recusa).
    const nome = (bruto as { customName?: unknown } | null)?.customName;
    if (typeof nome === "string" && nome.trim().length > NOME_PROPRIO_MAXIMO) {
      return apiError(c, 422, "nome_longo", `Use até ${NOME_PROPRIO_MAXIMO} caracteres.`);
    }
    const corpo = CorpoDoPatchSchema.safeParse(bruto);
    if (!corpo.success) return dadosInvalidos(c);

    const resultado = await patchTransaction(
      c.var.db,
      householdId,
      c.req.param("id"),
      corpo.data,
      agora().toISOString(),
    );
    if (resultado.tipo === "nao_encontrada")
      return apiError(c, 404, "not_found", "Transação não encontrada.");
    if (resultado.tipo === "recusada") return apiError(c, 422, resultado.codigo, resultado.mensagem);
    return c.json(resultado.detalhe, 200);
  });

  // "É pagamento de cartão" (TASK-0404): liga ou desliga; 422 fora de saída de conta.
  rotas.put("/:id/card-payment", async (c) => {
    const { householdId, memberId } = getSession(c);
    let bruto: unknown;
    try {
      bruto = await c.req.json();
    } catch {
      return dadosInvalidos(c);
    }
    const corpo = CorpoDoCardPaymentSchema.safeParse(bruto);
    if (!corpo.success) return dadosInvalidos(c);
    const resultado = await marcarPagamentoDeCartao(c.var.db, {
      householdId,
      memberId,
      transactionId: c.req.param("id"),
      isCardPayment: corpo.data.isCardPayment,
      now: agora(),
    });
    if (resultado.tipo === "nao_encontrada")
      return apiError(c, 404, "not_found", "Transação não encontrada.");
    if (resultado.tipo === "recusada") return apiError(c, 422, "movimento_invalido", resultado.mensagem);
    return c.json(resultado.resposta, 200);
  });

  return rotas;
}
