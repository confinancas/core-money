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
import { columnsOf, schemaVersion } from "../backup/schema-info";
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

// O lote que troca os dados: apaga, poda quem não está no arquivo, regrava a partir do preparo e solta o preparo.
export function comandosDaTroca(
  d1: D1Database,
  entrada: { householdId: string; memberIds: string[]; connectionIds: string[] },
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
    const colunas = columnsOf(t);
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
      !BACKUP_TABLES.every((t) => Number.isInteger((contagens as Record<string, unknown>)[t]))
    ) {
      return respondeDadosInvalidos(c);
    }
    const esperadas = contagens as Record<string, number>;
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
      return apiError(
        c,
        409,
        "contagem_diferente",
        "Faltaram linhas no envio. Os dados atuais foram mantidos.",
      );
    }

    try {
      await d1.batch(
        comandosDaTroca(d1, {
          householdId: corpo.householdId,
          memberIds: corpo.memberIds,
          connectionIds: corpo.connectionIds,
        }),
      );
    } catch (erro) {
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
