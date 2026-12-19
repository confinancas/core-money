import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import type { Hono } from "hono";
import { beforeEach, describe, expect, it } from "vitest";
import { establishmentKey } from "../../src/shared/establishment-key";
import { createApp } from "../../src/worker/app";
import type { AppEnv } from "../../src/worker/env";
import { aquecerOPortao, semearPronto } from "./helpers/app";
import {
  AGORA,
  categoriaDoLar,
  criarLar,
  criarRegra,
  inserirTransacao,
  type Lar,
  lerTransacao,
} from "./helpers/regras";

// O estorno acompanha a compra (TASK-0229): a redução da mensalidade que já seguia a mensalidade (categorized_by =
// 'estorno') leva o tipo e a categoria que o casal escolhe depois para ela, pelo PATCH do tipo, pelo PUT da categoria
// (com e sem "Aplicar a todas"), pela regra nova com "Aplicar a todas" e pela fatia do retroativo. Valores fictícios.

beforeEach(async () => {
  await semearPronto(env.DB);
  await aquecerOPortao(createApp({}));
});

type Resposta = { status: number; corpo: Record<string, unknown> };

async function chamar(app: Hono<AppEnv>, method: string, path: string, body?: unknown): Promise<Resposta> {
  const ctx = createExecutionContext();
  const init: RequestInit = { method };
  if (body !== undefined) {
    init.headers = { "content-type": "application/json" };
    init.body = JSON.stringify(body);
  }
  const resposta = await app.fetch(new Request(`http://matrimoney.test${path}`, init), env, ctx);
  await waitOnExecutionContext(ctx);
  const texto = await resposta.text();
  return { status: resposta.status, corpo: texto ? (JSON.parse(texto) as Record<string, unknown>) : {} };
}

const appDoLar = (lar: Lar): Hono<AppEnv> =>
  createApp({ resolveSession: async () => lar, agora: () => new Date(AGORA) });

const MENSALIDADE = "Mensalidade - Plano do cartão";
const REDUCAO = "Redução Mensalidade - Plano do cartão";

// Duas mensalidades (outubro e novembro) e as reduções que já as seguiam, como a TASK-0228 deixa.
async function cenario(lar: Lar) {
  const ligada = {
    categoryId: categoriaDoLar(lar, "outros"),
    spendType: "prazeres",
    spendTypeSource: "padrao",
  };
  const mensalidade = (localDate: string) =>
    inserirTransacao(lar, {
      na: "cartao",
      movement: "compra",
      amountCents: -10_000,
      descricao: MENSALIDADE,
      localDate,
      categorizedBy: "regra",
      ...ligada,
    });
  const reducao = (
    localDate: string,
    extra: { categorizedBy?: string; spendType?: string; spendTypeSource?: string; removedAt?: string } = {},
  ) =>
    inserirTransacao(lar, {
      na: "cartao",
      movement: "estorno",
      amountCents: 5_000,
      descricao: REDUCAO,
      localDate,
      categorizedBy: "estorno",
      ...ligada,
      ...extra,
    });
  return {
    outubro: await mensalidade("2026-10-07"),
    novembro: await mensalidade("2026-11-07"),
    reducaoDeOutubro: await reducao("2026-10-20"),
    reducaoDeNovembro: await reducao("2026-11-20"),
    // O casal escolheu a categoria desta redução: fica como está.
    escolhidaPeloCasal: await reducao("2026-11-21", { categorizedBy: lar.memberId }),
    // O casal escolheu só o tipo desta: a categoria acompanha, o tipo fica.
    tipoEscolhido: await reducao("2026-11-22", { spendType: "conforto", spendTypeSource: "escolhido" }),
    removida: await reducao("2026-11-23", { removedAt: AGORA }),
  };
}

describe("Estorno acompanha a compra (TASK-0229)", () => {
  it("o tipo escolhido na mensalidade vai para a redução que a segue, e só para ela", async () => {
    const lar = await criarLar();
    const c = await cenario(lar);

    const r = await chamar(appDoLar(lar), "PATCH", `/api/transactions/${c.novembro}`, { spendType: "fixos" });
    expect(r.status).toBe(200);

    expect(await lerTransacao(c.reducaoDeNovembro)).toMatchObject({
      category_id: categoriaDoLar(lar, "outros"),
      spend_type: "fixos",
      spend_type_source: "regra",
      categorized_by: "estorno",
      categorized_at: AGORA,
    });
    expect(await lerTransacao(c.reducaoDeOutubro)).toMatchObject({
      spend_type: "prazeres",
      spend_type_source: "padrao",
    });
    expect(await lerTransacao(c.escolhidaPeloCasal)).toMatchObject({
      spend_type: "prazeres",
      categorized_by: lar.memberId,
    });
    expect(await lerTransacao(c.tipoEscolhido)).toMatchObject({
      spend_type: "conforto",
      spend_type_source: "escolhido",
    });
    expect((await lerTransacao(c.removida)).spend_type).toBe("prazeres");
  });

  it("a categoria escolhida na mensalidade, sem e com 'Aplicar a todas', vai para as reduções que a seguem", async () => {
    const lar = await criarLar();
    const c = await cenario(lar);
    const app = appDoLar(lar);

    const so = await chamar(app, "PUT", `/api/transactions/${c.novembro}/category`, {
      categoryId: categoriaDoLar(lar, "casa-contas"),
      applyToAll: false,
    });
    expect(so.status).toBe(200);
    expect(await lerTransacao(c.reducaoDeNovembro)).toMatchObject({
      category_id: categoriaDoLar(lar, "casa-contas"),
      spend_type: "fixos",
      spend_type_source: "categoria",
    });
    expect((await lerTransacao(c.reducaoDeOutubro)).category_id).toBe(categoriaDoLar(lar, "outros"));
    expect(await lerTransacao(c.tipoEscolhido)).toMatchObject({
      category_id: categoriaDoLar(lar, "casa-contas"),
      spend_type: "conforto",
    });
    expect((await lerTransacao(c.escolhidaPeloCasal)).category_id).toBe(categoriaDoLar(lar, "outros"));

    const todas = await chamar(app, "PUT", `/api/transactions/${c.novembro}/category`, {
      categoryId: categoriaDoLar(lar, "impostos"),
      applyToAll: true,
    });
    expect(todas.status).toBe(200);
    // Só a mensalidade de outubro entra na fatia (a de novembro é a da requisição): a redução não conta como aplicada.
    expect(todas.corpo.retroactive).toEqual({ applied: 1, remaining: 0 });
    for (const reducao of [c.reducaoDeOutubro, c.reducaoDeNovembro]) {
      expect(await lerTransacao(reducao)).toMatchObject({
        category_id: categoriaDoLar(lar, "impostos"),
        spend_type: "fixos",
        categorized_by: "estorno",
      });
    }
  });

  it("a regra nova com 'Aplicar a todas' e a fatia do retroativo levam as reduções junto", async () => {
    const lar = await criarLar();
    const c = await cenario(lar);
    const app = appDoLar(lar);

    const nova = await chamar(app, "POST", "/api/rules", {
      transactionId: c.novembro,
      set: { categoryId: categoriaDoLar(lar, "assinaturas"), spendType: "fixos" },
      createdFrom: "aplicar_todas",
    });
    expect(nova.status).toBe(201);
    expect(nova.corpo.retroactive).toEqual({ applied: 2, remaining: 0 });
    for (const reducao of [c.reducaoDeOutubro, c.reducaoDeNovembro]) {
      expect(await lerTransacao(reducao)).toMatchObject({
        category_id: categoriaDoLar(lar, "assinaturas"),
        spend_type: "fixos",
        spend_type_source: "regra",
      });
    }

    // Outra regra da mesma chave (a anterior sai), com a fatia do retroativo chamada à parte.
    await env.DB.prepare("UPDATE rules SET disabled_at = ? WHERE household_id = ?")
      .bind(AGORA, lar.householdId)
      .run();
    const regra = await criarRegra(lar, {
      scope: "estabelecimento",
      matchValue: establishmentKey(MENSALIDADE) ?? "",
      setCategoryId: categoriaDoLar(lar, "lazer"),
      setSpendType: "conforto",
      createdFrom: "aplicar_todas",
    });
    const fatia = await chamar(app, "POST", `/api/rules/${regra}/apply-retroactive`);
    expect(fatia.status).toBe(200);
    expect(fatia.corpo).toMatchObject({ applied: 2, remaining: 0 });
    expect(await lerTransacao(c.reducaoDeOutubro)).toMatchObject({
      category_id: categoriaDoLar(lar, "lazer"),
      spend_type: "conforto",
      spend_type_source: "regra",
    });
  });
});
