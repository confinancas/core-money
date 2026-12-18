import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { RespostaDoInicioSchema } from "../../../src/shared/api/home";
import { RespostaDosSaldosSchema } from "../../../src/shared/api/saldos";
import { createApp } from "../../../src/worker/app";
import { aquecerOPortao, callApi, semearPronto } from "../helpers/app";
import { AGORA, criarLar, criarOutroLar, type Lar } from "../helpers/regras";

// Saldo em conta (TASK-0225): GET /api/balances e o campo accounts de GET /api/home. Dados [TEST].

beforeEach(async () => {
  await semearPronto(env.DB);
  await aquecerOPortao(createApp({}));
});

const appDoLar = (lar: Pick<Lar, "householdId" | "memberId">) =>
  createApp({ resolveSession: async () => lar, agora: () => new Date(AGORA) });

async function conta(
  lar: Lar,
  id: string,
  kind: string,
  saldo: number,
  banco = lar.bankItemId,
): Promise<void> {
  await env.DB.prepare(
    "INSERT INTO accounts (id, bank_item_id, kind, name, balance_cents, overdraft_used_cents, balance_at) VALUES (?, ?, ?, ?, ?, 0, ?)",
  )
    .bind(id, banco, kind, `[TEST] ${id}`, saldo, AGORA)
    .run();
}

const lerSaldos = async (lar: Pick<Lar, "householdId" | "memberId">) => {
  const resposta = await callApi(appDoLar(lar), "GET", "/api/balances");
  expect(resposta.status).toBe(200);
  return RespostaDosSaldosSchema.parse(await resposta.json()).accounts;
};

describe("GET /api/balances", () => {
  it("401 sem sessão", async () => {
    const resposta = await callApi(createApp({ resolveSession: async () => null }), "GET", "/api/balances");
    expect(resposta.status).toBe(401);
  });

  it("correntes, poupança e caixinha do lar; investimento, banco desconectado e outro lar ficam de fora", async () => {
    const lar = await criarLar();
    await env.DB.prepare("UPDATE accounts SET balance_cents = -248310 WHERE id = ?")
      .bind(lar.accountId)
      .run();
    await conta(lar, "[TEST] poupanca", "poupanca", 1_000);
    await conta(lar, "[TEST] caixinha", "caixinha", 2_000);
    await conta(lar, "[TEST] acoes", "outra", 9_000_000);
    // Caixinha resgatada: não veio na última leitura do banco e ficou com o saldo antigo.
    await conta(lar, "[TEST] resgatada", "caixinha", 82_000);
    await env.DB.prepare(
      "UPDATE accounts SET balance_at = '2026-10-01T03:00:00.000Z' WHERE id = '[TEST] resgatada'",
    ).run();
    const desligado = crypto.randomUUID();
    await env.DB.prepare(
      "INSERT INTO bank_items (id, connection_id, institution_name, disconnected_at, created_at) SELECT ?, connection_id, '[TEST] Velho', ?, ? FROM bank_items WHERE id = ?",
    )
      .bind(desligado, AGORA, AGORA, lar.bankItemId)
      .run();
    await conta(lar, "[TEST] do-desligado", "corrente", 5_000, desligado);

    const contas = await lerSaldos(lar);
    expect(contas.map((c) => [c.id, c.kind, c.balanceCents])).toEqual([
      ["[TEST] caixinha", "caixinha", 2_000],
      [lar.accountId, "corrente", -248_310],
      ["[TEST] poupanca", "poupanca", 1_000],
    ]);
    expect(contas[1]).toMatchObject({
      bankName: "[TEST] Banco",
      connectionLabel: "[TEST] Conexão",
      overdraftCents: 0,
    });

    // O Início traz as mesmas contas.
    const inicio = RespostaDoInicioSchema.parse(
      await (await callApi(appDoLar(lar), "GET", "/api/home")).json(),
    );
    expect(inicio.accounts).toEqual(contas);

    // Outro lar não enxerga as contas deste.
    expect(await lerSaldos(await criarOutroLar())).toEqual([]);
  });
});
