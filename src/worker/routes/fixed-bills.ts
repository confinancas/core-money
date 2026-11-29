import type { Context } from "hono";
import { Hono } from "hono";
import { CorpoDaMarcaSchema, type PagamentoDoCiclo, validarCorpoDaConta } from "../../shared/api/fixed-bills";
import { cycleForDate } from "../../shared/cycle";
import { todayInSaoPaulo } from "../../shared/sao-paulo-date";
import { loadCalendar } from "../cycle/calendar";
import { COUNTS_SQL } from "../cycle/predicates";
import type { AppEnv } from "../env";
import {
  archiveFixedBill,
  corpoDaContaAtual,
  createFixedBill,
  currentCycle,
  getFixedBill,
  listFixedBills,
  setTransactionFixedBill,
  updateFixedBill,
} from "../fixed-bills/service";
import { getSession, requireHousehold, type SessionResolver } from "../household/context";
import { apiError } from "../http/errors";

// Contas fixas (TASK-0406). Sessão obrigatória; tudo do lar da sessão: conta de outro lar responde 404.

const naoEncontrada = (c: Context<AppEnv>) => apiError(c, 404, "not_found", "Conta não encontrada.");
const dadosInvalidos = (c: Context<AppEnv>) => apiError(c, 400, "dados_invalidos", "Dados inválidos.");

async function corpoJson(c: Context<AppEnv>): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    return undefined;
  }
}

export function contasFixasRoutes(
  resolveSession: SessionResolver,
  agora: () => Date = () => new Date(),
): Hono<AppEnv> {
  const rotas = new Hono<AppEnv>();
  rotas.use(requireHousehold(resolveSession));

  rotas.get("/", async (c) => {
    const { householdId } = getSession(c);
    return c.json({ fixedBills: await listFixedBills(c.var.db, householdId) });
  });

  rotas.get("/:id", async (c) => {
    const { householdId } = getSession(c);
    const conta = await getFixedBill(c.var.db, householdId, c.req.param("id"));
    if (conta === null) return naoEncontrada(c);
    return c.json({ fixedBill: conta });
  });

  rotas.post("/", async (c) => {
    const { householdId } = getSession(c);
    const bruto = await corpoJson(c);
    if (bruto === undefined) return dadosInvalidos(c);
    const validado = validarCorpoDaConta(bruto, null);
    if (!validado.ok) return apiError(c, 422, `invalid_${validado.erro.field}`, validado.erro.message);
    const ciclo = await currentCycle(c.var.db, householdId, agora());
    const resultado = await createFixedBill(c.var.db, { householdId, dados: validado.dados, ciclo });
    if (resultado.tipo === "recusada")
      return apiError(c, 422, `invalid_${resultado.field}`, resultado.message);
    if (resultado.tipo !== "ok") return naoEncontrada(c);
    return c.json({ fixedBill: resultado.fixedBill, occurrence: resultado.occurrence }, 201);
  });

  rotas.patch("/:id", async (c) => {
    const { householdId } = getSession(c);
    const id = c.req.param("id");
    const bruto = await corpoJson(c);
    if (bruto === undefined) return dadosInvalidos(c);
    const atual = await getFixedBill(c.var.db, householdId, id);
    if (atual === null) return naoEncontrada(c);
    const validado = validarCorpoDaConta(bruto, corpoDaContaAtual(atual));
    if (!validado.ok) return apiError(c, 422, `invalid_${validado.erro.field}`, validado.erro.message);
    const ciclo = await currentCycle(c.var.db, householdId, agora());
    const resultado = await updateFixedBill(c.var.db, { householdId, id, dados: validado.dados, ciclo });
    if (resultado.tipo === "recusada")
      return apiError(c, 422, `invalid_${resultado.field}`, resultado.message);
    if (resultado.tipo !== "ok") return naoEncontrada(c);
    return c.json({ fixedBill: resultado.fixedBill }, 200);
  });

  rotas.delete("/:id", async (c) => {
    const { householdId } = getSession(c);
    const ciclo = await currentCycle(c.var.db, householdId, agora());
    const arquivada = await archiveFixedBill(c.var.db, {
      householdId,
      id: c.req.param("id"),
      ciclo,
      now: agora().toISOString(),
    });
    if (!arquivada) return naoEncontrada(c);
    return c.json({ ok: true }, 200);
  });

  return rotas;
}

// PUT /api/transactions/:id/fixed-bill, montada em /api/transactions.
export function marcaDeContaFixaRoutes(
  resolveSession: SessionResolver,
  agora: () => Date = () => new Date(),
): Hono<AppEnv> {
  const rotas = new Hono<AppEnv>();
  rotas.use(requireHousehold(resolveSession));
  rotas.put("/:id/fixed-bill", async (c) => {
    const { householdId } = getSession(c);
    const corpo = CorpoDaMarcaSchema.safeParse(await corpoJson(c));
    if (!corpo.success) return dadosInvalidos(c);
    const resultado = await setTransactionFixedBill(c.var.db, {
      householdId,
      transactionId: c.req.param("id"),
      fixedBillId: corpo.data.fixedBillId,
      scope: corpo.data.scope ?? "transacao",
      now: agora().toISOString(),
    });
    if (resultado.tipo === "nao_encontrada")
      return apiError(c, 404, "not_found", "Transação não encontrada.");
    if (resultado.tipo === "conta_nao_encontrada") return naoEncontrada(c);
    if (resultado.tipo === "recusada") return apiError(c, 422, "movimento_invalido", resultado.mensagem);
    return c.json(resultado.resposta, 200);
  });
  return rotas;
}

const POR_PAGINA = 50;

const codificar = (localDate: string, id: string): string => btoa(`${localDate}|${id}`);
function decodificar(cursor: string): { localDate: string; id: string } | null {
  try {
    const [localDate, id] = atob(cursor).split("|");
    return localDate && id ? { localDate, id } : null;
  } catch {
    return null;
  }
}

type LinhaDoPagamento = {
  id: string;
  movement: string;
  movement_original: string | null;
  local_date: string;
  amount_cents: number;
  title: string;
  institution_name: string | null;
  bill_id: string | null;
  bill_name: string | null;
};

// O título segue o nome mostrado (nome corrigido, Pix para/TED para, descrição do extrato).
const SQL_PAGAMENTOS = `SELECT t.id AS id, t.movement AS movement, t.movement_original AS movement_original,
    t.local_date AS local_date, t.amount_cents AS amount_cents,
    COALESCE(NULLIF(TRIM(t.custom_name), ''),
      CASE WHEN TRIM(IFNULL(t.counterparty_name, '')) <> '' AND COALESCE(t.movement_original, t.movement) = 'pix_enviado'
        THEN 'Pix para ' || TRIM(t.counterparty_name)
        WHEN TRIM(IFNULL(t.counterparty_name, '')) <> '' AND COALESCE(t.movement_original, t.movement) = 'ted_enviada'
        THEN 'TED para ' || TRIM(t.counterparty_name) END,
      t.original_description) AS title,
    bi.institution_name AS institution_name, fb.id AS bill_id, fb.name AS bill_name
  FROM transactions AS t
  LEFT JOIN accounts AS a ON a.id = t.account_id
  LEFT JOIN bank_items AS bi ON bi.id = a.bank_item_id
  LEFT JOIN fixed_bills AS fb ON fb.id = t.fixed_bill_id AND fb.household_id = t.household_id
  WHERE t.household_id = ? AND t.cycle_key = ? AND t.card_id IS NULL AND ${COUNTS_SQL}
    AND t.amount_cents < 0 AND t.movement IN ('boleto', 'debito', 'pix_enviado', 'ted_enviada', 'outro', 'pagamento_fatura')`;

// GET /api/cycle/payments, montada em /api/cycle.
export function pagamentosDoCicloRoutes(
  resolveSession: SessionResolver,
  agora: () => Date = () => new Date(),
): Hono<AppEnv> {
  const rotas = new Hono<AppEnv>();
  rotas.use(requireHousehold(resolveSession));
  rotas.get("/payments", async (c) => {
    const { householdId } = getSession(c);
    const qual = c.req.query("ciclo") ?? "atual";
    if (qual !== "atual" && qual !== "anterior") return apiError(c, 422, "invalid_ciclo", "Ciclo inválido.");
    const cursorTexto = c.req.query("cursor");
    const cursor = cursorTexto === undefined ? null : decodificar(cursorTexto);
    if (cursorTexto !== undefined && cursor === null)
      return apiError(c, 422, "invalid_cursor", "Cursor inválido.");

    const calendario = await loadCalendar(c.var.db, householdId);
    const atual = cycleForDate(todayInSaoPaulo(agora()), calendario);
    const posicao = atual === null ? -1 : calendario.findIndex((ciclo) => ciclo.key === atual.key);
    const chave = qual === "atual" ? atual?.key : posicao > 0 ? calendario[posicao - 1]?.key : undefined;
    if (chave === undefined) return c.json({ items: [], nextCursor: null });

    const depois = cursor === null ? "" : " AND (t.local_date < ? OR (t.local_date = ? AND t.id < ?))";
    const parametros = cursor === null ? [] : [cursor.localDate, cursor.localDate, cursor.id];
    const lidas = await c.var.db.$client
      .prepare(`${SQL_PAGAMENTOS}${depois} ORDER BY t.local_date DESC, t.id DESC LIMIT ${POR_PAGINA + 1}`)
      .bind(householdId, chave, ...parametros)
      .all();
    const linhas = lidas.results as LinhaDoPagamento[];
    const pagina = linhas.slice(0, POR_PAGINA);
    const ultima = pagina[pagina.length - 1];
    const items: PagamentoDoCiclo[] = pagina.map((linha) => {
      const base = linha.movement_original ?? linha.movement;
      const id = encodeURIComponent(linha.id);
      return {
        transactionId: linha.id,
        title: linha.title,
        movement: base,
        localDate: linha.local_date,
        institutionName: linha.institution_name,
        amountCents: linha.amount_cents,
        fixedBill:
          linha.bill_id !== null && linha.bill_name !== null
            ? { id: linha.bill_id, name: linha.bill_name }
            : null,
        isCardPayment: linha.movement === "pagamento_fatura",
        detailPath: base === "pix_enviado" || base === "ted_enviada" ? `/pix/${id}` : `/compras/${id}`,
      };
    });
    return c.json({
      items,
      nextCursor: linhas.length > POR_PAGINA && ultima ? codificar(ultima.local_date, ultima.id) : null,
    });
  });
  return rotas;
}
