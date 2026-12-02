// Restauração do backup (TASK-0108): POST /api/restore/begin, /rows e /finish.
// Desvio da spec, pedido pelo Opus: restaurar nunca perde dado. As linhas entram em tabelas de preparo
// (_restore_<tabela>), e só o /finish mexe nos dados reais, num lote único (uma transação do D1): se qualquer
// passo falhar, o banco continua como estava. Cada página usa 1 chamada ao D1, como na spec.
import type { Context, Next } from "hono";
import { Hono } from "hono";
import { getCookie } from "hono/cookie";
import {
  BACKUP_PAGE_SIZE,
  BACKUP_TABLES,
  NULLED_COLUMNS,
  STAGE_PREFIX,
  UPSERT_TABLES,
} from "../../shared/backup/tables";
import { columnsOf, requiredColumnsOf, schemaVersion } from "../backup/schema-info";
import type { AppEnv } from "../env";
import type { SessionResolver } from "../household/context";
import { apiError } from "../http/errors";
import { lerCorpo, respondeDadosInvalidos } from "../setup/chaves";
import { COOKIE_DA_CONFIGURACAO, getSetupState } from "../setup/state";

const MAX_PARAMETROS = 100;
const stage = (tabela: string) => `${STAGE_PREFIX}${tabela}`;
const ehTexto = (v: unknown): v is string => typeof v === "string";
const ehListaDeTexto = (v: unknown): v is string[] => Array.isArray(v) && v.every(ehTexto);

type Contexto = Context<AppEnv>;

// No modo pronto, exige sessão; no cadastro, o cookie do código de primeiro acesso.
function guarda(resolveSession: SessionResolver) {
  return async (c: Contexto, next: Next) => {
    const estado = await getSetupState(c.var.db, getCookie(c, COOKIE_DA_CONFIGURACAO));
    if (estado.mode === "pronto") {
      const sessao = await resolveSession(c);
      if (!sessao) return apiError(c, 401, "nao_autenticado", "Entre de novo para continuar.");
      c.set("session", sessao);
    } else if (!estado.unlocked) {
      return apiError(c, 403, "codigo_necessario", "Digite o código de primeiro acesso para continuar.");
    } else if (estado.mode !== "cadastro") {
      return apiError(c, 503, "configuracao_pendente", "Configuração pendente.");
    }
    await next();
  };
}

// Em uso (pronto): só o mesmo lar, e quem restaura precisa estar no arquivo. Numa instalação nova, tudo vale.
async function conferirLar(c: Contexto, householdId: string, memberIds: string[]) {
  const sessao = c.var.session;
  if (!sessao) return null;
  const atual = await c.var.db.$client.prepare("SELECT id FROM households LIMIT 1").first<{ id: string }>();
  if (atual && atual.id !== householdId) {
    return apiError(
      c,
      409,
      "backup_de_outra_instalacao",
      "Este backup é de outra instalação. Restaure numa instalação nova.",
    );
  }
  if (!memberIds.includes(sessao.memberId)) {
    return apiError(
      c,
      409,
      "backup_sem_voce",
      "Este backup é de antes de você entrar. Peça para quem já estava restaurar.",
    );
  }
  return null;
}

// Insere nas tabelas de preparo, em comandos de até 100 parâmetros.
function inserirNoPreparo(d1: D1Database, tabela: string, colunas: string[], linhas: unknown[][]) {
  const porComando = Math.max(1, Math.floor(MAX_PARAMETROS / colunas.length));
  const lista = colunas.map((n) => `"${n}"`).join(", ");
  const marcas = `(${colunas.map(() => "?").join(", ")})`;
  const comandos: D1PreparedStatement[] = [];
  for (let i = 0; i < linhas.length; i += porComando) {
    const fatia = linhas.slice(i, i + porComando);
    comandos.push(
      d1
        .prepare(`INSERT INTO "${stage(tabela)}" (${lista}) VALUES ${fatia.map(() => marcas).join(", ")}`)
        .bind(...fatia.flat()),
    );
  }
  return comandos;
}

// Apaga as tabelas de preparo (as recusas do /finish não deixam sobra).
async function soltarPreparo(d1: D1Database): Promise<void> {
  try {
    await d1.batch(BACKUP_TABLES.map((t) => d1.prepare(`DROP TABLE IF EXISTS "${stage(t)}"`)));
  } catch {
    // o próximo begin refaz o preparo do zero
  }
}

// O lote que troca os dados: apaga, poda quem não está no arquivo, regrava a partir do preparo e solta o preparo.
export function comandosDaTroca(
  d1: D1Database,
  entrada: {
    householdId: string;
    memberIds: string[];
    connectionIds: string[];
    // Colunas que o arquivo trouxe, por tabela com linhas. As que faltam (banco anterior) recebem o DEFAULT.
    colunas: Record<string, string[]>;
  },
): D1PreparedStatement[] {
  const membros = JSON.stringify(entrada.memberIds);
  const conexoes = JSON.stringify(entrada.connectionIds);
  const lar = entrada.householdId;
  const naoEstaEm = "NOT IN (SELECT value FROM json_each(?))";
  const comandos: D1PreparedStatement[] = [];
  for (const t of [...BACKUP_TABLES].reverse()) {
    if (!(t in UPSERT_TABLES)) comandos.push(d1.prepare(`DELETE FROM "${t}"`));
  }
  comandos.push(
    d1.prepare(`DELETE FROM sessions WHERE member_id ${naoEstaEm}`).bind(membros),
    d1.prepare(`DELETE FROM passkeys WHERE member_id ${naoEstaEm}`).bind(membros),
    // Push (TASK-0704): a inscrição aponta para members (ON DELETE no action) e é por aparelho, fora do backup.
    d1.prepare(`DELETE FROM push_subscriptions WHERE member_id ${naoEstaEm}`).bind(membros),
    d1
      .prepare(`DELETE FROM invites WHERE member_id ${naoEstaEm} OR created_by ${naoEstaEm}`)
      .bind(membros, membros),
    d1.prepare("DELETE FROM invites WHERE household_id IS NOT NULL AND household_id <> ?").bind(lar),
    d1.prepare(`DELETE FROM members WHERE id ${naoEstaEm}`).bind(membros),
    d1.prepare(`DELETE FROM pluggy_connections WHERE id ${naoEstaEm}`).bind(conexoes),
    d1.prepare("DELETE FROM households WHERE id <> ?").bind(lar),
  );
  for (const t of BACKUP_TABLES) {
    const anuladas = NULLED_COLUMNS[t] ?? [];
    const colunas = entrada.colunas[t];
    if (!colunas) continue;
    const lista = colunas.map((n) => `"${n}"`).join(", ");
    // Colunas anuladas saem NULL mesmo que o arquivo traga valor.
    const origem = colunas.map((n) => (anuladas.includes(n) ? "NULL" : `"${n}"`)).join(", ");
    const chave = UPSERT_TABLES[t];
    if (chave) {
      const atualiza = colunas
        .filter((n) => !chave.includes(n) && !anuladas.includes(n))
        .map((n) => `"${n}" = excluded."${n}"`)
        .join(", ");
      comandos.push(
        d1.prepare(
          `INSERT INTO "${t}" (${lista}) SELECT ${origem} FROM "${stage(t)}" WHERE true ON CONFLICT (${chave.join(", ")}) DO UPDATE SET ${atualiza}`,
        ),
      );
    } else {
      comandos.push(
        d1.prepare(`INSERT INTO "${t}" (${lista}) SELECT ${origem} FROM "${stage(t)}" ORDER BY rowid`),
      );
    }
  }
  for (const t of BACKUP_TABLES) comandos.push(d1.prepare(`DROP TABLE "${stage(t)}"`));
  return comandos;
}

export function restoreRoutes(resolveSession: SessionResolver): Hono<AppEnv> {
  const rotas = new Hono<AppEnv>();
  rotas.use(guarda(resolveSession));

  rotas.post("/begin", async (c) => {
    const corpo = await lerCorpo(c);
    if (
      corpo === null ||
      !Number.isInteger(corpo.schemaVersion) ||
      !ehTexto(corpo.householdId) ||
      !ehListaDeTexto(corpo.memberIds) ||
      !Number.isInteger(corpo.rowCount)
    ) {
      return respondeDadosInvalidos(c);
    }
    const d1 = c.var.db.$client;
    if ((corpo.schemaVersion as number) > (await schemaVersion(d1))) {
      return apiError(
        c,
        409,
        "backup_mais_novo",
        "Este backup é de uma versão mais nova. Atualize esta instalação.",
      );
    }
    const recusa = await conferirLar(c, corpo.householdId, corpo.memberIds);
    if (recusa) return recusa;
    // O preparo recomeça do zero (sobras de uma tentativa que parou saem aqui). Nada dos dados reais é tocado.
    await d1.batch(
      BACKUP_TABLES.flatMap((t) => [
        d1.prepare(`DROP TABLE IF EXISTS "${stage(t)}"`),
        d1.prepare(`CREATE TABLE "${stage(t)}" AS SELECT * FROM "${t}" WHERE 0`),
      ]),
    );
    return c.json({ ok: true });
  });

  rotas.post("/rows", async (c) => {
    const corpo = await lerCorpo(c);
    if (
      corpo === null ||
      !ehTexto(corpo.table) ||
      !Array.isArray(corpo.columns) ||
      !Array.isArray(corpo.rows)
    ) {
      return respondeDadosInvalidos(c);
    }
    const tabela = corpo.table;
    if (!BACKUP_TABLES.includes(tabela)) return apiError(c, 400, "tabela_invalida", "Tabela inválida.");
    const existentes = columnsOf(tabela);
    const colunas = corpo.columns as unknown[];
    if (
      colunas.length === 0 ||
      colunas.length > MAX_PARAMETROS ||
      new Set(colunas).size !== colunas.length ||
      !colunas.every((n) => ehTexto(n) && existentes.includes(n))
    ) {
      return apiError(c, 400, "coluna_desconhecida", "Coluna desconhecida.");
    }
    const linhas = corpo.rows as unknown[];
    const formaOk =
      linhas.length >= 1 &&
      linhas.length <= BACKUP_PAGE_SIZE &&
      linhas.every(
        (l) =>
          Array.isArray(l) &&
          l.length === colunas.length &&
          l.every((v) => v === null || ehTexto(v) || (typeof v === "number" && Number.isFinite(v))),
      );
    if (!formaOk) return apiError(c, 400, "linhas_invalidas", "Linhas inválidas.");

    const anuladas = NULLED_COLUMNS[tabela] ?? [];
    const limpas = (linhas as unknown[][]).map((l) =>
      l.map((v, i) => (anuladas.includes(colunas[i] as string) ? null : v)),
    );
    const d1 = c.var.db.$client;
    try {
      await d1.batch(inserirNoPreparo(d1, tabela, colunas as string[], limpas));
    } catch (erro) {
      if (String(erro).includes("no such table")) {
        return apiError(
          c,
          409,
          "restauracao_nao_iniciada",
          "A restauração não foi iniciada. Comece de novo.",
        );
      }
      throw erro;
    }
    return c.json({ inserted: limpas.length });
  });

  rotas.post("/finish", async (c) => {
    const corpo = await lerCorpo(c);
    const contagens = corpo?.counts;
    if (
      corpo === null ||
      !ehTexto(corpo.householdId) ||
      !ehListaDeTexto(corpo.memberIds) ||
      !ehListaDeTexto(corpo.connectionIds) ||
      typeof contagens !== "object" ||
      contagens === null ||
      !Object.values(contagens).every((n) => Number.isInteger(n) && n >= 0) ||
      (corpo.columns !== undefined && (typeof corpo.columns !== "object" || corpo.columns === null))
    ) {
      return respondeDadosInvalidos(c);
    }
    // Backup de banco anterior: tabela sem contagem no arquivo vale 0.
    const informadas = contagens as Record<string, number>;
    const esperadas: Record<string, number> = Object.fromEntries(
      BACKUP_TABLES.map((t) => [t, informadas[t] ?? 0]),
    );
    const declaradas = (corpo.columns ?? {}) as Record<string, unknown>;
    const recusa = await conferirLar(c, corpo.householdId, corpo.memberIds);
    if (recusa) return recusa;

    const d1 = c.var.db.$client;
    // Antes de mexer em qualquer dado real: o preparo tem de ter exatamente as linhas do arquivo.
    let noPreparo: number[];
    try {
      const lidas = await d1.batch(
        BACKUP_TABLES.map((t) => d1.prepare(`SELECT COUNT(*) AS n FROM "${stage(t)}"`)),
      );
      noPreparo = lidas.map((r) => (r.results[0] as { n: number }).n);
    } catch {
      return apiError(c, 409, "restauracao_nao_iniciada", "A restauração não foi iniciada. Comece de novo.");
    }
    if (BACKUP_TABLES.some((t, i) => noPreparo[i] !== esperadas[t])) {
      await soltarPreparo(d1);
      return apiError(
        c,
        409,
        "contagem_diferente",
        "Faltaram linhas no envio. Os dados atuais foram mantidos.",
      );
    }

    // Colunas por tabela com linhas: nenhuma desconhecida; as que faltam precisam de DEFAULT ou aceitar nulo.
    const colunas: Record<string, string[]> = {};
    for (const t of BACKUP_TABLES) {
      if (esperadas[t] === 0) continue;
      const lista = declaradas[t];
      const reais = columnsOf(t);
      if (!ehListaDeTexto(lista) || lista.length === 0 || lista.some((n) => !reais.includes(n))) {
        await soltarPreparo(d1);
        return apiError(
          c,
          400,
          "coluna_desconhecida",
          "Coluna desconhecida. Os dados atuais foram mantidos.",
        );
      }
      if (requiredColumnsOf(t).some((n) => !lista.includes(n))) {
        await soltarPreparo(d1);
        return apiError(
          c,
          409,
          "colunas_faltando",
          "O arquivo não traz uma coluna obrigatória. Os dados atuais foram mantidos.",
        );
      }
      colunas[t] = lista;
    }

    try {
      await d1.batch(
        comandosDaTroca(d1, {
          householdId: corpo.householdId,
          memberIds: corpo.memberIds,
          connectionIds: corpo.connectionIds,
          colunas,
        }),
      );
    } catch (erro) {
      await soltarPreparo(d1);
      console.error(`restauração recusada: ${erro instanceof Error ? erro.message.slice(0, 200) : "erro"}`);
      return apiError(
        c,
        409,
        "restauracao_recusada",
        "O arquivo não cabe nos dados. Os dados atuais foram mantidos.",
      );
    }

    const finais = await d1.batch(BACKUP_TABLES.map((t) => d1.prepare(`SELECT COUNT(*) AS n FROM "${t}"`)));
    return c.json({
      counts: Object.fromEntries(
        BACKUP_TABLES.map((t, i) => [t, ((finais[i] as D1Result).results[0] as { n: number }).n]),
      ),
    });
  });

  return rotas;
}
