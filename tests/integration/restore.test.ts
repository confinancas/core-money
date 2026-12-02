import { env } from "cloudflare:test";
import type { RegistrationResponseJSON } from "@simplewebauthn/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { BACKUP_TABLES } from "../../src/shared/backup/tables";
import { createApp } from "../../src/worker/app";
import type { RegistroVerificado, WebAuthnVerifier } from "../../src/worker/auth/webauthn";
import { resetSetupCacheForTests } from "../../src/worker/setup/state";
import { CODIGO_DE_TESTE, COOKIE_DE_TESTE, callApi, semearPrimeiroAcesso, semearPronto } from "./helpers/app";
import {
  chama,
  esvaziarTudo,
  exportarPelaApi,
  lerTudo,
  restaurarPelaApi,
  semearDados,
} from "./helpers/backup";
import {
  COOKIE_DE_SESSAO_DE_TESTE,
  contaSql,
  semearLar,
  semearSessao,
  valorDoCookie,
} from "./helpers/sessao";

const REGISTRO = (id: string): RegistroVerificado => ({
  id,
  publicKey: `PUB-${id}`,
  counter: 0,
  transports: ["internal"],
});
let proximo = 0;
const webauthn: WebAuthnVerifier = {
  verifyRegistration: vi.fn(async () => REGISTRO(`[TEST] cred-novo-${++proximo}`)),
};
const app = createApp({ webauthn });
const RESPOSTA = { id: "x", rawId: "x", type: "public-key", response: {}, clientExtensionResults: {} };

async function prepara(opcoes: { transacoes?: number; conjuge?: boolean } = {}) {
  await semearPronto(env.DB);
  const lar = await semearLar(env.DB);
  await semearSessao(env.DB, { memberId: lar.memberId, passkeyId: lar.passkeyId });
  const { conjugeId } = await semearDados(env.DB, lar, opcoes);
  return { ...lar, conjugeId };
}

const COLUNAS_ANULADAS = ["client_id_enc", "client_secret_enc", "iv", "client_secret_iv"];

beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  await env.DB.batch(BACKUP_TABLES.map((t) => env.DB.prepare(`DROP TABLE IF EXISTS "_restore_${t}"`)));
});

describe("restaurar na mesma instalação", () => {
  it("ida e volta com 2.000+ linhas: mesmo conteúdo, continua logado, aparelhos e chaves continuam", async () => {
    const lar = await prepara({ transacoes: 2000, conjuge: true });
    const { backup } = await exportarPelaApi(app, COOKIE_DE_SESSAO_DE_TESTE);
    expect(backup.totalRows).toBeGreaterThan(2000);

    const antes = await lerTudo(env.DB);
    // Mudanças depois do backup: uma transação a menos, uma conexão nova (com banco e conta) e um insight novo.
    await env.DB.batch([
      env.DB.prepare("DELETE FROM categorization_queue"),
      env.DB.prepare("DELETE FROM transactions WHERE id = '[TEST] tx-7'"),
      env.DB.prepare(
        "INSERT INTO pluggy_connections (id, household_id, label, created_at) VALUES ('[TEST] conn-nova', ?, '[TEST] Nova', '2026-11-25T00:00:00.000Z')",
      ).bind(lar.householdId),
      env.DB.prepare(
        "INSERT INTO bank_items (id, connection_id, institution_name, created_at) VALUES ('[TEST] item-novo', '[TEST] conn-nova', '[TEST] Banco Novo', '2026-11-25T00:00:00.000Z')",
      ),
      env.DB.prepare(
        "INSERT INTO accounts (id, bank_item_id, kind, name, balance_cents, balance_at) VALUES ('[TEST] conta-nova', '[TEST] item-novo', 'outra', 'n', 1, '2026-11-25T00:00:00.000Z')",
      ),
      env.DB.prepare("UPDATE households SET cycle_start_day = 20"),
    ]);

    const r = await restaurarPelaApi(app, backup, COOKIE_DE_SESSAO_DE_TESTE);
    expect(r.status).toBe(200);
    expect(await lerTudo(env.DB)).toEqual(antes);

    // Continua logado, os aparelhos dos dois continuam e a chave do Meu Pluggy segue valendo.
    expect((await chama(app, "GET", "/api/backup/meta", undefined, COOKIE_DE_SESSAO_DE_TESTE)).status).toBe(
      200,
    );
    expect(await contaSql("SELECT COUNT(*) AS n FROM passkeys")).toBe(2);
    expect(await contaSql("SELECT COUNT(*) AS n FROM sessions")).toBe(2);
    const conexao = await env.DB.prepare(
      "SELECT client_id_enc, client_secret_enc, iv, client_secret_iv FROM pluggy_connections WHERE id = '[TEST] conn-1'",
    ).first<Record<string, string>>();
    expect(conexao).toEqual({
      client_id_enc: "ENC-CLIENT-ID-TEST",
      client_secret_enc: "ENC-CLIENT-SECRET-TEST",
      iv: "IV-TEST-1",
      client_secret_iv: "IV-TEST-2",
    });
    // Conexão criada depois do backup some com o banco e a conta dela; as tabelas de preparo somem.
    expect(await contaSql("SELECT COUNT(*) AS n FROM pluggy_connections WHERE id = '[TEST] conn-nova'")).toBe(
      0,
    );
    expect(await contaSql("SELECT COUNT(*) AS n FROM bank_items WHERE id = '[TEST] item-novo'")).toBe(0);
    expect(
      await contaSql("SELECT COUNT(*) AS n FROM sqlite_master WHERE substr(name, 1, 9) = '_restore_'"),
    ).toBe(0);
    expect(
      await contaSql("SELECT COUNT(*) AS n FROM app_secrets WHERE ciphertext = 'SEGREDO-CIFRADO-TEST'"),
    ).toBe(1);
  }, 60_000);

  it("backup de antes do cônjuge: 409 backup_sem_voce para o cônjuge; o titular restaura e o cônjuge some com os aparelhos", async () => {
    const lar = await prepara();
    const { backup } = await exportarPelaApi(app, COOKIE_DE_SESSAO_DE_TESTE);
    // O cônjuge entra depois do backup.
    await semearDados2(lar.householdId);
    await semearSessao(env.DB, {
      memberId: "[TEST] conjuge-1",
      passkeyId: "[TEST] cred-conjuge",
      token: "TOKEN-CONJUGE-TEST-0108-000000000000000000",
    });
    // Inscrições de push (TASK-0704): a do cônjuge que sai some, a do titular fica; sem isso a restauração dá 409.
    await env.DB.batch(
      [
        ["[TEST] push-titular", lar.memberId],
        ["[TEST] push-conjuge", "[TEST] conjuge-1"],
      ].map(([id, membro]) =>
        env.DB.prepare(
          "INSERT INTO push_subscriptions (id, member_id, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, 'p', 'a', '2026-12-01T00:00:00.000Z')",
        ).bind(id, membro, `https://fcm.googleapis.com/fcm/send/${id}`),
      ),
    );
    const recusa = await restaurarPelaApi(app, backup, "mm_sess=TOKEN-CONJUGE-TEST-0108-000000000000000000");
    expect(recusa.status).toBe(409);
    expect(recusa.corpo.error).toBe("backup_sem_voce");
    expect(await contaSql("SELECT COUNT(*) AS n FROM members")).toBe(2);

    const ok = await restaurarPelaApi(app, backup, COOKIE_DE_SESSAO_DE_TESTE);
    expect(ok.status).toBe(200);
    expect(await contaSql("SELECT COUNT(*) AS n FROM members WHERE role = 'conjuge'")).toBe(0);
    expect(await contaSql("SELECT COUNT(*) AS n FROM passkeys WHERE id = '[TEST] cred-conjuge'")).toBe(0);
    expect(await contaSql("SELECT COUNT(*) AS n FROM sessions WHERE member_id = '[TEST] conjuge-1'")).toBe(0);
    expect(await contaSql("SELECT COUNT(*) AS n FROM passkeys")).toBe(1);
    expect(
      await contaSql("SELECT COUNT(*) AS n FROM push_subscriptions WHERE id = '[TEST] push-conjuge'"),
    ).toBe(0);
    expect(
      await contaSql("SELECT COUNT(*) AS n FROM push_subscriptions WHERE id = '[TEST] push-titular'"),
    ).toBe(1);
  });

  it("backup de versão anterior do banco: sem uma tabela inteira e sem uma coluna NOT NULL DEFAULT, restaura com o padrão", async () => {
    await prepara({ transacoes: 5 });
    await env.DB.prepare("UPDATE sync_runs SET slices_total = 7, slices_done = 3").run();
    const { backup } = await exportarPelaApi(app, COOKIE_DE_SESSAO_DE_TESTE);
    const antes = await lerTudo(env.DB);

    // Arquivo de um banco anterior: sem a tabela alerts (0019) e sem as colunas slices_* de sync_runs (0013).
    const antigo = {
      ...backup,
      schemaVersion: backup.schemaVersion - 1,
      tables: backup.tables
        .filter((t) => t.name !== "alerts")
        .map((t) => {
          if (t.name !== "sync_runs") return t;
          const fora = ["slices_total", "slices_done"].map((c) => t.columns.indexOf(c));
          return {
            ...t,
            columns: t.columns.filter((_, i) => !fora.includes(i)),
            rows: t.rows.map((l) => l.filter((_, i) => !fora.includes(i))),
          };
        }),
    };
    const r = await restaurarPelaApi(app, antigo, COOKIE_DE_SESSAO_DE_TESTE);
    expect(r.status).toBe(200);

    const depois = await lerTudo(env.DB);
    expect(depois.alerts).toEqual([]);
    const run = await env.DB.prepare("SELECT slices_total, slices_done, kind FROM sync_runs").first();
    expect(run).toEqual({ slices_total: 0, slices_done: 0, kind: "manual" });
    for (const t of BACKUP_TABLES) {
      if (t === "alerts" || t === "sync_runs") continue;
      expect(depois[t], t).toEqual(antes[t]);
    }
  });

  it("backup sem uma coluna obrigatória sem padrão: recusado e o banco fica como estava", async () => {
    await prepara({ transacoes: 5 });
    const { backup } = await exportarPelaApi(app, COOKIE_DE_SESSAO_DE_TESTE);
    const antes = await lerTudo(env.DB);
    const ruim = {
      ...backup,
      tables: backup.tables.map((t) => {
        if (t.name !== "accounts") return t;
        const i = t.columns.indexOf("balance_cents");
        return {
          ...t,
          columns: t.columns.filter((_, k) => k !== i),
          rows: t.rows.map((l) => l.filter((_, k) => k !== i)),
        };
      }),
    };
    const r = await restaurarPelaApi(app, ruim, COOKIE_DE_SESSAO_DE_TESTE);
    expect(r.status).toBe(409);
    expect(r.corpo.error).toBe("colunas_faltando");
    expect(await lerTudo(env.DB)).toEqual(antes);
  });

  it("backup mais novo: 409 backup_mais_novo, nada muda", async () => {
    await prepara();
    const { backup } = await exportarPelaApi(app, COOKIE_DE_SESSAO_DE_TESTE);
    const antes = await lerTudo(env.DB);
    const r = await restaurarPelaApi(
      app,
      { ...backup, schemaVersion: backup.schemaVersion + 1 },
      COOKIE_DE_SESSAO_DE_TESTE,
    );
    expect(r.status).toBe(409);
    expect(r.corpo.error).toBe("backup_mais_novo");
    expect(await lerTudo(env.DB)).toEqual(antes);
  });

  it("backup de outra instalação em uso: 409 backup_de_outra_instalacao", async () => {
    await prepara();
    const { backup } = await exportarPelaApi(app, COOKIE_DE_SESSAO_DE_TESTE);
    const r = await restaurarPelaApi(
      app,
      { ...backup, householdId: "[TEST] outro-lar" },
      COOKIE_DE_SESSAO_DE_TESTE,
    );
    expect(r.status).toBe(409);
    expect(r.corpo.error).toBe("backup_de_outra_instalacao");
  });

  it("sem sessão no modo pronto: 401; sem código no cadastro: 403", async () => {
    await prepara();
    expect((await chama(app, "POST", "/api/restore/begin", {})).status).toBe(401);
    await env.DB.batch([env.DB.prepare("DELETE FROM invites")]);
    // Sem primeiro acesso usado e sem código no cookie: o código é exigido.
    await semearPrimeiroAcesso(env.DB, false);
    await callApi(app, "POST", "/api/setup/skip-ai", undefined, { cookie: COOKIE_DE_TESTE });
    expect((await chama(app, "POST", "/api/restore/begin", {})).status).toBe(403);
  });
});

async function semearDados2(householdId: string) {
  await env.DB.batch([
    env.DB.prepare(
      "INSERT INTO members (id, household_id, name, role, created_at) VALUES ('[TEST] conjuge-1', ?, '[TEST] Pessoa B', 'conjuge', '2026-11-25T00:00:00.000Z')",
    ).bind(householdId),
    env.DB.prepare(
      "INSERT INTO passkeys (id, member_id, public_key, counter, device_name, added_via, created_at) VALUES ('[TEST] cred-conjuge', '[TEST] conjuge-1', 'PUB-B', 0, 'Android', 'convite', '2026-11-25T00:00:00.000Z')",
    ),
  ]);
}

describe("restaurar sem perder dado (tudo ou nada)", () => {
  // Cada caso recusado no fim da restauração tem de deixar o banco exatamente como estava.
  async function backupComLinhaRuim(
    ruim: (b: Awaited<ReturnType<typeof exportarPelaApi>>["backup"]) => void,
  ) {
    await prepara({ transacoes: 30, conjuge: true });
    const { backup } = await exportarPelaApi(app, COOKIE_DE_SESSAO_DE_TESTE);
    ruim(backup);
    return backup;
  }

  it("linha que viola uma regra do banco (movimento inválido): recusa no fim e o banco volta ao que era", async () => {
    const backup = await backupComLinhaRuim((b) => {
      const t = b.tables.find((x) => x.name === "transactions");
      if (!t) throw new Error("sem transactions");
      (t.rows[3] as unknown[])[t.columns.indexOf("movement")] = "movimento-que-nao-existe";
    });
    const antes = await lerTudo(env.DB, [...BACKUP_TABLES, "passkeys", "sessions", "app_secrets"]);
    const r = await restaurarPelaApi(app, backup, COOKIE_DE_SESSAO_DE_TESTE);
    expect(r.status).toBe(409);
    expect(r.corpo.error).toBe("restauracao_recusada");
    // A recusa não deixa sobra de preparo.
    expect(
      await contaSql("SELECT COUNT(*) AS n FROM sqlite_master WHERE substr(name, 1, 9) = '_restore_'"),
    ).toBe(0);
    expect(await lerTudo(env.DB, [...BACKUP_TABLES, "passkeys", "sessions", "app_secrets"])).toEqual(antes);
  });

  it("linha órfã (chave estrangeira): o lote inteiro volta, mesmo depois dos DELETE", async () => {
    const backup = await backupComLinhaRuim((b) => {
      const t = b.tables.find((x) => x.name === "transactions");
      if (!t) throw new Error("sem transactions");
      (t.rows[0] as unknown[])[t.columns.indexOf("bank_item_id")] = "[TEST] banco-que-nao-existe";
    });
    const antes = await lerTudo(env.DB);
    const r = await restaurarPelaApi(app, backup, COOKIE_DE_SESSAO_DE_TESTE);
    expect(r.status).toBe(409);
    expect(await lerTudo(env.DB)).toEqual(antes);
  });

  it("chave repetida no arquivo: recusada, nada muda", async () => {
    const backup = await backupComLinhaRuim((b) => {
      const t = b.tables.find((x) => x.name === "accounts");
      if (!t) throw new Error("sem accounts");
      t.rows.push(t.rows[0] as never);
    });
    const antes = await lerTudo(env.DB);
    const r = await restaurarPelaApi(app, backup, COOKIE_DE_SESSAO_DE_TESTE);
    expect(r.status).toBe(409);
    expect(await lerTudo(env.DB)).toEqual(antes);
  });

  it("erro na página 3 (envio interrompido): o finish recusa e os dados atuais ficam; recomeçar do begin termina certo", async () => {
    await prepara({ transacoes: 120 });
    const { backup } = await exportarPelaApi(app, COOKIE_DE_SESSAO_DE_TESTE);
    const antes = await lerTudo(env.DB);
    await env.DB.prepare("DELETE FROM transactions WHERE id = '[TEST] tx-9'").run();
    const comMudanca = await lerTudo(env.DB);

    // Envio até a página 2 de transactions e para (o navegador caiu); o finish chega com a contagem do arquivo.
    const begin = await chama(
      app,
      "POST",
      "/api/restore/begin",
      {
        schemaVersion: backup.schemaVersion,
        householdId: backup.householdId,
        memberIds: backup.memberIds,
        rowCount: backup.totalRows,
      },
      COOKIE_DE_SESSAO_DE_TESTE,
    );
    expect(begin.status).toBe(200);
    const t = backup.tables.find((x) => x.name === "transactions");
    if (!t) throw new Error("sem transactions");
    for (const i of [0, 50]) {
      const p = await chama(
        app,
        "POST",
        "/api/restore/rows",
        { table: "transactions", columns: t.columns, rows: t.rows.slice(i, i + 50) },
        COOKIE_DE_SESSAO_DE_TESTE,
      );
      expect(p.status).toBe(200);
    }
    const fim = await chama(
      app,
      "POST",
      "/api/restore/finish",
      {
        householdId: backup.householdId,
        memberIds: backup.memberIds,
        connectionIds: ["[TEST] conn-1"],
        counts: Object.fromEntries(backup.tables.map((x) => [x.name, x.rows.length])),
      },
      COOKIE_DE_SESSAO_DE_TESTE,
    );
    expect(fim.status).toBe(409);
    expect(fim.corpo.error).toBe("contagem_diferente");
    expect(
      await contaSql("SELECT COUNT(*) AS n FROM sqlite_master WHERE substr(name, 1, 9) = '_restore_'"),
    ).toBe(0);
    expect(await lerTudo(env.DB)).toEqual(comMudanca);

    // Tentar de novo: recomeça do begin e termina certo.
    const de_novo = await restaurarPelaApi(app, backup, COOKIE_DE_SESSAO_DE_TESTE);
    expect(de_novo.status).toBe(200);
    expect(await lerTudo(env.DB)).toEqual(antes);
  });

  it("finish sem begin: 409 restauracao_nao_iniciada", async () => {
    const lar = await prepara();
    const r = await chama(
      app,
      "POST",
      "/api/restore/finish",
      {
        householdId: lar.householdId,
        memberIds: [lar.memberId],
        connectionIds: [],
        counts: Object.fromEntries(BACKUP_TABLES.map((t) => [t, 0])),
      },
      COOKIE_DE_SESSAO_DE_TESTE,
    );
    expect(r.status).toBe(409);
    expect(r.corpo.error).toBe("restauracao_nao_iniciada");
  });
});

describe("validação das páginas", () => {
  it("tabela fora do registro, coluna desconhecida, valor objeto e 51 linhas: 400 e nada gravado", async () => {
    const lar = await prepara();
    await chama(
      app,
      "POST",
      "/api/restore/begin",
      { schemaVersion: 1, householdId: lar.householdId, memberIds: [lar.memberId], rowCount: 1 },
      COOKIE_DE_SESSAO_DE_TESTE,
    );
    const manda = (corpo: unknown) =>
      chama(app, "POST", "/api/restore/rows", corpo, COOKIE_DE_SESSAO_DE_TESTE);
    const colunas = ["name", "enabled"];

    const a = await manda({ table: "app_secrets", columns: ["name"], rows: [["x"]] });
    expect([a.status, a.corpo.error]).toEqual([400, "tabela_invalida"]);
    const b = await manda({ table: "feature_flags", columns: ["name", "nao_existe"], rows: [["x", 1]] });
    expect([b.status, b.corpo.error]).toEqual([400, "coluna_desconhecida"]);
    const c = await manda({ table: "feature_flags", columns: colunas, rows: [["x", { a: 1 }]] });
    expect([c.status, c.corpo.error]).toEqual([400, "linhas_invalidas"]);
    const d = await manda({
      table: "feature_flags",
      columns: colunas,
      rows: Array.from({ length: 51 }, (_, i) => [`f${i}`, 1]),
    });
    expect([d.status, d.corpo.error]).toEqual([400, "linhas_invalidas"]);
    const e = await manda({ table: "feature_flags", columns: colunas, rows: [["x"]] });
    expect([e.status, e.corpo.error]).toEqual([400, "linhas_invalidas"]);

    expect(await contaSql('SELECT COUNT(*) AS n FROM "_restore_feature_flags"')).toBe(0);
  });

  it("colunas anuladas: valor de chave enviado no arquivo é descartado", async () => {
    const lar = await prepara();
    await chama(
      app,
      "POST",
      "/api/restore/begin",
      { schemaVersion: 1, householdId: lar.householdId, memberIds: [lar.memberId], rowCount: 1 },
      COOKIE_DE_SESSAO_DE_TESTE,
    );
    const r = await chama(
      app,
      "POST",
      "/api/restore/rows",
      {
        table: "pluggy_connections",
        columns: ["id", "household_id", "label", "created_at", ...COLUNAS_ANULADAS],
        rows: [
          [
            "[TEST] c9",
            lar.householdId,
            "[TEST] c9",
            "2026-11-01",
            "VAZOU-1",
            "VAZOU-2",
            "VAZOU-3",
            "VAZOU-4",
          ],
        ],
      },
      COOKIE_DE_SESSAO_DE_TESTE,
    );
    expect(r.status).toBe(200);
    const linha = await env.DB.prepare(
      'SELECT client_id_enc, client_secret_enc, iv, client_secret_iv FROM "_restore_pluggy_connections"',
    ).first<Record<string, unknown>>();
    expect(Object.values(linha ?? {})).toEqual([null, null, null, null]);
  });
});

describe("instalação nova (modo cadastro)", () => {
  async function abreCadastro() {
    resetSetupCacheForTests();
    await semearPrimeiroAcesso(env.DB, false);
    await callApi(app, "POST", "/api/setup/skip-ai", undefined, { cookie: COOKIE_DE_TESTE });
  }

  it("restaura num banco vazio com o mesmo conteúdo, conexões sem chaves, e o modo continua cadastro", async () => {
    await prepara({ transacoes: 2000, conjuge: true });
    const { backup } = await exportarPelaApi(app, COOKIE_DE_SESSAO_DE_TESTE);
    const antes = await lerTudo(env.DB);
    const secretos = await lerTudo(env.DB, ["app_secrets"]);

    await esvaziarTudo(env.DB);
    await env.DB.prepare("DELETE FROM app_secrets").run();
    await env.DB.prepare(
      "INSERT INTO app_secrets (name, ciphertext, iv, updated_at) VALUES ('claude_api_key', 'CHAVE-DESTA-INSTALACAO-TEST', 'IV-NOVO', '2026-12-01T00:00:00.000Z')",
    ).run();
    await abreCadastro();

    const r = await restaurarPelaApi(app, backup, COOKIE_DE_TESTE);
    expect(r.status).toBe(200);

    const depois = await lerTudo(env.DB);
    // feature_flags: a flag sem_ia da instalação nova fica (o assistente de configuração depende dela).
    for (const t of BACKUP_TABLES) {
      if (t === "pluggy_connections") continue;
      const esperado =
        t === "feature_flags" ? [...(antes[t] ?? []), '{"name":"sem_ia","enabled":1}'].sort() : antes[t];
      expect(depois[t], t).toEqual(esperado);
    }
    const conexao = await env.DB.prepare("SELECT * FROM pluggy_connections").first<Record<string, unknown>>();
    for (const c of COLUNAS_ANULADAS) expect(conexao?.[c]).toBeNull();
    expect(conexao?.label).toBe("[TEST] Conexão 1");
    // Os aparelhos não vêm, o segredo da instalação nova continua, e o modo continua cadastro.
    expect(await contaSql("SELECT COUNT(*) AS n FROM passkeys")).toBe(0);
    expect(await contaSql("SELECT COUNT(*) AS n FROM sessions")).toBe(0);
    expect(
      await contaSql(
        "SELECT COUNT(*) AS n FROM app_secrets WHERE ciphertext = 'CHAVE-DESTA-INSTALACAO-TEST'",
      ),
    ).toBe(1);
    expect(secretos.app_secrets).not.toEqual(
      await lerTudo(env.DB, ["app_secrets"]).then((x) => x.app_secrets),
    );
    const status = await chama(app, "GET", "/api/setup/status", undefined, COOKIE_DE_TESTE);
    expect(status.corpo.mode).toBe("cadastro");
    expect(
      await contaSql("SELECT COUNT(*) AS n FROM invites WHERE kind = 'primeiro_acesso' AND used_at IS NULL"),
    ).toBe(1);
  }, 90_000);

  it("escolher quem é: a passkey, a sessão e o modo pronto; o outro membro fica sem aparelho", async () => {
    await prepara({ transacoes: 3, conjuge: true });
    const { backup } = await exportarPelaApi(app, COOKIE_DE_SESSAO_DE_TESTE);
    await esvaziarTudo(env.DB);
    await abreCadastro();
    expect((await restaurarPelaApi(app, backup, COOKIE_DE_TESTE)).status).toBe(200);

    const lista = await chama(app, "GET", "/api/setup/members", undefined, COOKIE_DE_TESTE);
    const membros = lista.corpo.members as { id: string; name: string; role: string }[];
    expect(membros.map((m) => m.role)).toEqual(["titular", "conjuge"]);
    const titular = membros[0];
    if (!titular) throw new Error("sem titular");

    const opcoes = await callApi(
      app,
      "POST",
      "/api/setup/claim/options",
      { memberId: titular.id },
      { cookie: COOKIE_DE_TESTE },
    );
    expect(opcoes.status).toBe(200);
    const desafio = valorDoCookie(opcoes, "mm_chal");
    const verifica = await callApi(
      app,
      "POST",
      "/api/setup/claim/verify",
      { memberId: titular.id, response: RESPOSTA as unknown as RegistrationResponseJSON },
      { cookie: `${COOKIE_DE_TESTE}; mm_chal=${desafio}` },
    );
    expect(verifica.status).toBe(201);
    expect(valorDoCookie(verifica, "mm_sess")).toBeTruthy();
    expect(await contaSql("SELECT COUNT(*) AS n FROM passkeys WHERE member_id = ?", titular.id)).toBe(1);
    expect(await contaSql("SELECT COUNT(*) AS n FROM passkeys")).toBe(1);
    expect(
      await contaSql(
        "SELECT COUNT(*) AS n FROM invites WHERE kind = 'primeiro_acesso' AND used_at IS NOT NULL",
      ),
    ).toBe(1);
    expect((await chama(app, "GET", "/api/setup/status")).corpo.mode).toBe("pronto");
  });

  it("duas pessoas escolhendo ao mesmo tempo: uma passkey só, a outra recebe 409", async () => {
    await prepara({ transacoes: 3, conjuge: true });
    const { backup } = await exportarPelaApi(app, COOKIE_DE_SESSAO_DE_TESTE);
    await esvaziarTudo(env.DB);
    await abreCadastro();
    await restaurarPelaApi(app, backup, COOKIE_DE_TESTE);
    const membros = (
      (await chama(app, "GET", "/api/setup/members", undefined, COOKIE_DE_TESTE)).corpo.members as {
        id: string;
      }[]
    ).map((m) => m.id);

    const preparos = await Promise.all(
      membros.map(async (id) => {
        const o = await callApi(
          app,
          "POST",
          "/api/setup/claim/options",
          { memberId: id },
          { cookie: COOKIE_DE_TESTE },
        );
        return { id, desafio: valorDoCookie(o, "mm_chal") };
      }),
    );
    const respostas = await Promise.all(
      preparos.map((p) =>
        callApi(
          app,
          "POST",
          "/api/setup/claim/verify",
          { memberId: p.id, response: RESPOSTA },
          { cookie: `${COOKIE_DE_TESTE}; mm_chal=${p.desafio}` },
        ),
      ),
    );
    expect(respostas.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await contaSql("SELECT COUNT(*) AS n FROM passkeys")).toBe(1);
    expect(await contaSql("SELECT COUNT(*) AS n FROM sessions")).toBe(1);
  });
});
