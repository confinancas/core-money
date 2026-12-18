import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { establishmentKey } from "../../src/shared/establishment-key";
import type { MappedTransaction } from "../../src/worker/bank/map";
import { ingestTransactions } from "../../src/worker/bank/repository";
import { processNewTransactions } from "../../src/worker/categorization/pipeline";
import { createDb } from "../../src/worker/db/client";
import { type Meter, newMeter } from "../../src/worker/db/metered-d1";
import { espiaDeParametros } from "./helpers/parametros";
import {
  AGORA,
  categoriaDoLar,
  contar,
  criarLar,
  criarOutroLar,
  criarRegra,
  inserirComprasEmLote,
  inserirTransacao,
  type Lar,
  lerTransacao,
} from "./helpers/regras";

// Importação real (ingestTransactions) com regras: o pipeline roda no afterIngest, só com os inseridos.
const linhaDaImportacao = (
  lar: Lar,
  extra: Partial<MappedTransaction> & { descricao: string; contraparte?: string | null; doc?: string | null },
): MappedTransaction => ({
  external_id: `[TEST] ext-${crypto.randomUUID()}`,
  account_id: null,
  card_id: lar.cardId,
  bill_id: null,
  futura: null,
  movement: "compra",
  occurred_at: "2026-11-09T14:00:00.000Z",
  local_date: "2026-11-09",
  amount_cents: -4590,
  original_description: extra.descricao,
  establishment_key: establishmentKey(extra.descricao),
  counterparty_name: extra.contraparte ?? null,
  counterparty_doc_masked: extra.doc ?? null,
  counterparty_bank: null,
  installment_number: null,
  installment_total: null,
  provider_category: null,
  provider_operation_type: null,
  ...extra,
});

async function importar(lar: Lar, linhas: MappedTransaction[], meter?: Meter): Promise<string[]> {
  const db = createDb(env.DB, meter ?? newMeter());
  const { insertedIds } = await ingestTransactions(db, {
    householdId: lar.householdId,
    bankItemId: lar.bankItemId,
    rows: linhas,
    now: AGORA,
  });
  return insertedIds;
}

describe("pipeline na importação: regras que valem para as compras novas", () => {
  it("cenário 2 e chave: ' pag*josedasilva ' entra em Serviços pela regra, com rule_id, e não fica pendente", async () => {
    const lar = await criarLar();
    const regra = await criarRegra(lar, {
      scope: "estabelecimento",
      matchValue: "PAG*JOSEDASILVA",
      setCategoryId: categoriaDoLar(lar, "servicos"),
    });

    const [id] = await importar(lar, [linhaDaImportacao(lar, { descricao: " pag*josedasilva " })]);

    const linha = await lerTransacao(id ?? "");
    expect(linha.category_id).toBe(categoriaDoLar(lar, "servicos"));
    expect(linha.categorized_by).toBe("regra");
    expect(linha.rule_id).toBe(regra);
    expect(linha.categorized_at).not.toBeNull();
  });

  it("cenário 13: regra criada em 'LOJA X 01/10' casa com 'LOJA X 02/10' (a marca de parcela sai da chave)", async () => {
    const lar = await criarLar();
    const regra = await criarRegra(lar, {
      scope: "estabelecimento",
      matchValue: establishmentKey("LOJA X 01/10") ?? "",
      setCategoryId: categoriaDoLar(lar, "mercado"),
    });

    const [id] = await importar(lar, [linhaDaImportacao(lar, { descricao: "LOJA X 02/10" })]);

    const linha = await lerTransacao(id ?? "");
    expect(linha.category_id).toBe(categoriaDoLar(lar, "mercado"));
    expect(linha.rule_id).toBe(regra);
  });

  it("'ASAAS12MAT' e 'ASAAS13MAT' são estabelecimentos diferentes: a regra de um não pega o outro", async () => {
    const lar = await criarLar();
    await criarRegra(lar, {
      scope: "estabelecimento",
      matchValue: "ASAAS12MAT",
      setCategoryId: categoriaDoLar(lar, "servicos"),
    });

    const [id] = await importar(lar, [linhaDaImportacao(lar, { descricao: "ASAAS13MAT" })]);

    const linha = await lerTransacao(id ?? "");
    expect(linha.category_id).toBeNull();
    expect(linha.rule_id).toBeNull();
  });

  it("cenário 2 com regra de destinatário: Pix enviado para o mesmo nome e documento entra com a categoria", async () => {
    const lar = await criarLar();
    const regra = await criarRegra(lar, {
      scope: "destinatario",
      matchValue: "[TEST] MARIA|***.456.789-**",
      setCategoryId: categoriaDoLar(lar, "lazer"),
      createdFrom: "lembrar",
    });

    const [id] = await importar(lar, [
      linhaDaImportacao(lar, {
        descricao: "[TEST] Pix enviado",
        movement: "pix_enviado",
        account_id: lar.accountId,
        card_id: null,
        amount_cents: -2000,
        contraparte: " [test] maria ",
        doc: "***.456.789-**",
        provider_operation_type: "PIX",
      }),
    ]);

    const linha = await lerTransacao(id ?? "");
    expect(linha.category_id).toBe(categoriaDoLar(lar, "lazer"));
    expect(linha.rule_id).toBe(regra);
  });
});

describe("pipeline: o que não entra na categoria", () => {
  it("cenário 8: a regra põe Serviços e a sugestão da IA (Presentes) continua como estava", async () => {
    const lar = await criarLar();
    await criarRegra(lar, {
      scope: "estabelecimento",
      matchValue: "PAG*JOSEDASILVA",
      setCategoryId: categoriaDoLar(lar, "servicos"),
    });
    const id = await inserirTransacao(lar, {
      movement: "compra",
      amountCents: -4590,
      descricao: "PAG*JOSEDASILVA",
      aiCategoryId: categoriaDoLar(lar, "presentes"),
    });

    const resultado = await processNewTransactions(
      createDb(env.DB, newMeter()),
      lar.householdId,
      [id],
      AGORA,
    );

    const linha = await lerTransacao(id);
    expect(linha.category_id).toBe(categoriaDoLar(lar, "servicos"));
    expect(linha.ai_category_id).toBe(categoriaDoLar(lar, "presentes"));
    expect(resultado.categorizedByRule).toEqual([id]);
    expect(resultado.pending).toEqual([]);
  });

  it("cenário 9: regra com categoria arquivada não grava; a compra fica sem categoria e em pending", async () => {
    const lar = await criarLar();
    await criarRegra(lar, {
      scope: "estabelecimento",
      matchValue: "PAG*JOSEDASILVA",
      setCategoryId: categoriaDoLar(lar, "servicos"),
    });
    await env.DB.prepare("UPDATE categories SET archived_at = ? WHERE id = ?")
      .bind(AGORA, categoriaDoLar(lar, "servicos"))
      .run();
    const id = await inserirTransacao(lar, {
      movement: "compra",
      amountCents: -4590,
      descricao: "PAG*JOSEDASILVA",
    });

    const resultado = await processNewTransactions(
      createDb(env.DB, newMeter()),
      lar.householdId,
      [id],
      AGORA,
    );

    expect((await lerTransacao(id)).category_id).toBeNull();
    expect(resultado.categorizedByRule).toEqual([]);
    expect(resultado.pending).toEqual([id]);
  });

  it("cenário 15: regra só de nome põe o nome, sem categoria e sem categorized_at, e a compra segue em pending", async () => {
    const lar = await criarLar();
    await criarRegra(lar, {
      scope: "estabelecimento",
      matchValue: "PADARIA DA ESQUINA",
      setCustomName: "Pão de cada dia",
    });
    const id = await inserirTransacao(lar, {
      movement: "compra",
      amountCents: -800,
      descricao: "PADARIA DA ESQUINA",
    });

    const resultado = await processNewTransactions(
      createDb(env.DB, newMeter()),
      lar.householdId,
      [id],
      AGORA,
    );

    const linha = await lerTransacao(id);
    expect(linha.custom_name).toBe("Pão de cada dia");
    expect(linha.category_id).toBeNull();
    expect(linha.categorized_by).toBeNull();
    expect(resultado.pending).toEqual([id]);
  });

  it("nome próprio da transação não é trocado pela regra", async () => {
    const lar = await criarLar();
    await criarRegra(lar, {
      scope: "estabelecimento",
      matchValue: "PADARIA DA ESQUINA",
      setCustomName: "Pão",
    });
    const id = await inserirTransacao(lar, {
      movement: "compra",
      amountCents: -800,
      descricao: "PADARIA DA ESQUINA",
      customName: "[TEST] Nome do casal",
    });

    await processNewTransactions(createDb(env.DB, newMeter()), lar.householdId, [id], AGORA);

    expect((await lerTransacao(id)).custom_name).toBe("[TEST] Nome do casal");
  });

  it("metas e investimentos nunca vão para uma compra de cartão: a categoria entra, o tipo não", async () => {
    const lar = await criarLar();
    await criarRegra(lar, {
      scope: "estabelecimento",
      matchValue: "CARTORIO X",
      setCategoryId: categoriaDoLar(lar, "servicos"),
      setSpendType: "metas",
    });

    const [id] = await importar(lar, [linhaDaImportacao(lar, { descricao: "CARTORIO X" })]);

    const linha = await lerTransacao(id ?? "");
    expect(linha.category_id).toBe(categoriaDoLar(lar, "servicos"));
    // TASK-0802: toda saída tem tipo. Cartão nunca fica com metas/investimentos: a categoria (sem tipo) cai no padrão.
    expect(linha.spend_type).toBe("prazeres");
    expect(linha.spend_type_source).toBe("padrao");
  });

  it("o tipo comum da regra vai para a compra, com a procedência 'regra'", async () => {
    const lar = await criarLar();
    await criarRegra(lar, { scope: "estabelecimento", matchValue: "FARMACIA Y", setSpendType: "extras" });

    const [id] = await importar(lar, [linhaDaImportacao(lar, { descricao: "FARMACIA Y" })]);

    const linha = await lerTransacao(id ?? "");
    expect(linha.spend_type).toBe("extras");
    expect(linha.spend_type_source).toBe("regra");
    expect(linha.category_id).toBeNull();
  });

  it("cenário 12: a regra e a transação de um lar não são lidas nem alteradas pelo pipeline de outro lar", async () => {
    const lar = await criarLar();
    await criarRegra(lar, {
      scope: "estabelecimento",
      matchValue: "PAG*JOSEDASILVA",
      setCategoryId: categoriaDoLar(lar, "servicos"),
    });
    const id = await inserirTransacao(lar, {
      movement: "compra",
      amountCents: -4590,
      descricao: "PAG*JOSEDASILVA",
    });
    const outro = await criarOutroLar();

    const resultado = await processNewTransactions(
      createDb(env.DB, newMeter()),
      outro.householdId,
      [id],
      AGORA,
    );

    const linha = await lerTransacao(id);
    expect(linha.category_id).toBeNull();
    expect(linha.household_id).toBe(lar.householdId);
    expect(resultado).toEqual({ categorizedByRule: [], pending: [] });
  });

  it("uma compra que já tem categoria não é tocada pela regra", async () => {
    const lar = await criarLar();
    await criarRegra(lar, {
      scope: "estabelecimento",
      matchValue: "PAG*JOSEDASILVA",
      setCategoryId: categoriaDoLar(lar, "servicos"),
    });
    const id = await inserirTransacao(lar, {
      movement: "compra",
      amountCents: -4590,
      descricao: "PAG*JOSEDASILVA",
      categoryId: categoriaDoLar(lar, "lazer"),
      categorizedBy: lar.memberId,
    });

    await processNewTransactions(createDb(env.DB, newMeter()), lar.householdId, [id], AGORA);

    expect((await lerTransacao(id)).category_id).toBe(categoriaDoLar(lar, "lazer"));
  });
});

describe("IOF da compra (TASK-0216)", () => {
  const compraNoCartao = (
    lar: Lar,
    extra: Partial<Parameters<typeof inserirTransacao>[1]> & { descricao: string },
  ) =>
    inserirTransacao(lar, {
      na: "cartao",
      movement: "compra",
      amountCents: -61230,
      localDate: "2026-11-23",
      categoryId: categoriaDoLar(lar, "assinaturas"),
      categorizedBy: "regra",
      spendType: "conforto",
      spendTypeSource: "categoria",
      ...extra,
    });
  const iof = (
    lar: Lar,
    descricao: string,
    valor: number,
    dia: string,
    extra: Partial<MappedTransaction> = {},
  ) =>
    linhaDaImportacao(lar, {
      descricao,
      amount_cents: valor,
      local_date: dia,
      occurred_at: `${dia}T14:00:00.000Z`,
      movement: valor > 0 ? "estorno" : "compra",
      ...extra,
    });

  it("o IOF com o nome da compra e o IOF sem nome (pelo par de mesmo valor) levam a categoria e o tipo da compra", async () => {
    const lar = await criarLar();
    await compraNoCartao(lar, { descricao: "[TEST] SERVICO* NUVEM" });

    const [devolvido, cobrado] = await importar(lar, [
      iof(lar, "IOF de volta de [TEST] Servico* Nuvem", 1700, "2026-11-23"),
      iof(lar, "IOF de compra internacional", -1700, "2026-11-24"),
    ]);

    for (const id of [devolvido, cobrado]) {
      const linha = await lerTransacao(id ?? "");
      expect(linha.category_id).toBe(categoriaDoLar(lar, "assinaturas"));
      expect(linha.spend_type).toBe("conforto");
      expect(linha.spend_type_source).toBe("categoria");
      expect(linha.categorized_by).toBe("iof");
      expect(linha.rule_id).toBeNull();
    }
  });

  it("IOF sem nome e sem par acha a compra pelos 3,5%; a regra do IOF perde para a compra, e IOF sem compra fica com a regra", async () => {
    const lar = await criarLar();
    await compraNoCartao(lar, { descricao: "[TEST] LOJA LA FORA", categoryId: categoriaDoLar(lar, "lazer") });
    const regra = await criarRegra(lar, {
      scope: "estabelecimento",
      matchValue: "IOF DE COMPRA INTERNACIONAL",
      setCategoryId: categoriaDoLar(lar, "outros"),
    });

    const [daCompra, semCompra] = await importar(lar, [
      iof(lar, "IOF de compra internacional", -2143, "2026-11-24"),
      iof(lar, "IOF de compra internacional", -500, "2026-11-24"),
    ]);

    const ligado = await lerTransacao(daCompra ?? "");
    expect(ligado.category_id).toBe(categoriaDoLar(lar, "lazer"));
    expect(ligado.categorized_by).toBe("iof");
    const solto = await lerTransacao(semCompra ?? "");
    expect(solto.category_id).toBe(categoriaDoLar(lar, "outros"));
    expect(solto.rule_id).toBe(regra);
  });

  it("a compra categorizada pela regra no mesmo lote já serve; outro cartão, fora da janela ou sem categoria não serve", async () => {
    const lar = await criarLar();
    await criarRegra(lar, {
      scope: "estabelecimento",
      matchValue: "[TEST] ASSINATURA X",
      setCategoryId: categoriaDoLar(lar, "assinaturas"),
    });
    await compraNoCartao(lar, { descricao: "[TEST] LONGE", localDate: "2026-11-10" });
    await compraNoCartao(lar, { descricao: "[TEST] SEM CATEGORIA", categoryId: null, categorizedBy: null });

    const [, junto, longe, semCategoria] = await importar(lar, [
      linhaDaImportacao(lar, {
        descricao: "[TEST] Assinatura X",
        amount_cents: -10000,
        local_date: "2026-11-23",
      }),
      iof(lar, "IOF de volta de [TEST] Assinatura X", 350, "2026-11-23"),
      iof(lar, "IOF de volta de [TEST] Longe", 2143, "2026-11-23"),
      iof(lar, "IOF de volta de [TEST] Sem categoria", 2143, "2026-11-23"),
    ]);

    expect((await lerTransacao(junto ?? "")).category_id).toBe(categoriaDoLar(lar, "assinaturas"));
    expect((await lerTransacao(longe ?? "")).category_id).toBeNull();
    expect((await lerTransacao(semCategoria ?? "")).category_id).toBeNull();
  });

  it("IOF com nome não casa pelo valor, e o IOF que o casal categorizou não muda", async () => {
    const lar = await criarLar();
    await compraNoCartao(lar, {
      descricao: "[TEST] OUTRA LOJA",
      amountCents: -10000,
      categoryId: categoriaDoLar(lar, "lazer"),
    });
    const escolhido = await inserirTransacao(lar, {
      na: "cartao",
      movement: "compra",
      amountCents: -350,
      descricao: "IOF de compra internacional",
      localDate: "2026-11-23",
      categoryId: categoriaDoLar(lar, "outros"),
      categorizedBy: lar.memberId,
    });

    const [comNome] = await importar(lar, [iof(lar, "IOF de volta de [TEST] Sem compra", 350, "2026-11-23")]);
    await processNewTransactions(createDb(env.DB, newMeter()), lar.householdId, [escolhido], AGORA);

    expect((await lerTransacao(comNome ?? "")).category_id).toBeNull();
    const doCasal = await lerTransacao(escolhido);
    expect(doCasal.category_id).toBe(categoriaDoLar(lar, "outros"));
    expect(doCasal.categorized_by).toBe(lar.memberId);
  });

  it("o tipo que o casal escolheu na compra vai como 'regra'; IOF da conta corrente não é tocado", async () => {
    const lar = await criarLar();
    await compraNoCartao(lar, {
      descricao: "[TEST] VIAGEM",
      spendType: "prazeres",
      spendTypeSource: "escolhido",
    });

    const [noCartao, naConta] = await importar(lar, [
      iof(lar, "IOF de volta de [TEST] Viagem", 2143, "2026-11-23"),
      iof(lar, "IOF de volta de [TEST] Viagem", 2143, "2026-11-23", {
        card_id: null,
        account_id: lar.accountId,
      }),
    ]);

    const linha = await lerTransacao(noCartao ?? "");
    expect(linha.spend_type).toBe("prazeres");
    expect(linha.spend_type_source).toBe("regra");
    expect((await lerTransacao(naConta ?? "")).category_id).toBeNull();
  });
});

describe("Estorno da compra (TASK-0228)", () => {
  const compra = (lar: Lar, extra: Partial<Parameters<typeof inserirTransacao>[1]> & { descricao: string }) =>
    inserirTransacao(lar, {
      na: "cartao",
      movement: "compra",
      amountCents: -10_000,
      localDate: "2026-11-07",
      categoryId: categoriaDoLar(lar, "outros"),
      categorizedBy: "regra",
      spendType: "fixos",
      spendTypeSource: "regra",
      ...extra,
    });
  const estorno = (lar: Lar, descricao: string, dia: string, extra: Partial<MappedTransaction> = {}) =>
    linhaDaImportacao(lar, {
      descricao,
      amount_cents: 5_000,
      local_date: dia,
      occurred_at: `${dia}T14:00:00.000Z`,
      movement: "estorno",
      ...extra,
    });

  it("a redução da mensalidade e o estorno da loja levam a categoria e o tipo da compra de mesmo valor ou da mais recente", async () => {
    const lar = await criarLar();
    await compra(lar, { descricao: "Mensalidade - Plano do cartão", localDate: "2026-10-07" });
    await compra(lar, {
      descricao: "Mensalidade - Plano do cartão",
      categoryId: categoriaDoLar(lar, "assinaturas"),
    });
    await compra(lar, {
      descricao: "[TEST] LOJA QUE DEVOLVE",
      localDate: "2026-09-25",
      categoryId: categoriaDoLar(lar, "lazer"),
      spendType: "prazeres",
      spendTypeSource: "categoria",
    });

    await compra(lar, {
      descricao: "[TEST] MARKETPLACE",
      amountCents: -5_000,
      localDate: "2026-11-01",
      categoryId: categoriaDoLar(lar, "lazer"),
    });
    await compra(lar, { descricao: "[TEST] MARKETPLACE", amountCents: -9_000, localDate: "2026-11-15" });

    const [reducao, devolucao, mesmoValor] = await importar(lar, [
      estorno(lar, "Redução Mensalidade - Plano do cartão", "2026-11-21"),
      estorno(lar, "[TEST] LOJA QUE DEVOLVE", "2026-11-20"),
      estorno(lar, "[TEST] MARKETPLACE", "2026-11-20"),
    ]);

    expect(await lerTransacao(reducao ?? "")).toMatchObject({
      category_id: categoriaDoLar(lar, "assinaturas"),
      spend_type: "fixos",
      spend_type_source: "regra",
      categorized_by: "estorno",
      rule_id: null,
    });
    expect(await lerTransacao(devolucao ?? "")).toMatchObject({
      category_id: categoriaDoLar(lar, "lazer"),
      spend_type: "prazeres",
      spend_type_source: "categoria",
      categorized_by: "estorno",
    });
    expect((await lerTransacao(mesmoValor ?? "")).category_id).toBe(categoriaDoLar(lar, "lazer"));
  });

  it("outro cartão, compra depois, a mais de 62 dias, sem categoria ou de outro nome não serve; a regra do estorno ganha", async () => {
    const lar = await criarLar();
    const outroCartao = crypto.randomUUID();
    await env.DB.prepare(
      "INSERT INTO cards (id, bank_item_id, last4, name) VALUES (?, ?, '9999', '[TEST] Outro')",
    )
      .bind(outroCartao, lar.bankItemId)
      .run();
    await compra(lar, { descricao: "[TEST] OUTRO CARTAO", localDate: "2026-11-10" });
    await env.DB.prepare(
      "UPDATE transactions SET card_id = ? WHERE establishment_key = '[TEST] OUTRO CARTAO'",
    )
      .bind(outroCartao)
      .run();
    await compra(lar, { descricao: "[TEST] DEPOIS", localDate: "2026-11-21" });
    await compra(lar, { descricao: "[TEST] LONGE", localDate: "2026-09-18" });
    await compra(lar, { descricao: "[TEST] SEM CATEGORIA", categoryId: null, categorizedBy: null });
    await compra(lar, { descricao: "[TEST] OUTRO NOME" });
    await compra(lar, { descricao: "[TEST] COM REGRA", categoryId: categoriaDoLar(lar, "lazer") });
    const regra = await criarRegra(lar, {
      scope: "estabelecimento",
      matchValue: "[TEST] COM REGRA",
      setCategoryId: categoriaDoLar(lar, "assinaturas"),
    });

    const ids = await importar(lar, [
      estorno(lar, "[TEST] OUTRO CARTAO", "2026-11-20"),
      estorno(lar, "[TEST] DEPOIS", "2026-11-20"),
      estorno(lar, "[TEST] LONGE", "2026-11-20"),
      estorno(lar, "[TEST] SEM CATEGORIA", "2026-11-20"),
      estorno(lar, "[TEST] OUTRO NOME DIFERENTE", "2026-11-20"),
      estorno(lar, "[TEST] COM REGRA", "2026-11-20"),
    ]);

    const linhas = await Promise.all(ids.map((id) => lerTransacao(id)));
    expect(linhas.slice(0, 5).map((linha) => [linha.category_id, linha.categorized_by])).toEqual(
      Array(5).fill([null, null]),
    );
    expect(linhas[5]).toMatchObject({ category_id: categoriaDoLar(lar, "assinaturas"), rule_id: regra });
  });

  it("migração 0026: o estorno já gravado segue a compra; o do casal, o IOF e o sem compra ficam", async () => {
    const lar = await criarLar();
    await compra(lar, { descricao: "Mensalidade - Plano do cartão" });
    await compra(lar, { descricao: "IOF de compra internacional", amountCents: -350 });
    const naFila = {
      na: "cartao" as const,
      movement: "estorno",
      amountCents: 5_000,
      localDate: "2026-11-21",
    };
    const reducao = await inserirTransacao(lar, {
      ...naFila,
      descricao: "Redução Mensalidade - Plano do cartão",
      spendType: "prazeres",
      spendTypeSource: "padrao",
    });
    const doCasal = await inserirTransacao(lar, {
      ...naFila,
      descricao: "Redução Mensalidade - Plano do cartão",
      categoryId: categoriaDoLar(lar, "lazer"),
      categorizedBy: lar.memberId,
    });
    const iof = await inserirTransacao(lar, { ...naFila, descricao: "IOF de compra internacional" });
    const semCompra = await inserirTransacao(lar, { ...naFila, descricao: "[TEST] SEM COMPRA" });

    const migracao = env.TEST_MIGRATIONS.find((m) => m.name.startsWith("0026_"));
    expect(migracao).toBeDefined();
    for (const comando of migracao?.queries ?? []) await env.DB.prepare(comando).run();

    expect(await lerTransacao(reducao)).toMatchObject({
      category_id: categoriaDoLar(lar, "outros"),
      spend_type: "fixos",
      spend_type_source: "regra",
      categorized_by: "estorno",
      rule_id: null,
    });
    expect(await lerTransacao(doCasal)).toMatchObject({
      category_id: categoriaDoLar(lar, "lazer"),
      categorized_by: lar.memberId,
    });
    // O IOF devolvido é do IOF da compra (ligarIofsACompraStmt), não do estorno.
    expect((await lerTransacao(iof)).category_id).toBeNull();
    expect((await lerTransacao(semCompra)).category_id).toBeNull();
  });
});

describe("custo do pipeline e da gravação", () => {
  it("pipeline com 100 transações: no máximo 3 chamadas ao D1, e nenhum comando com mais de 100 parâmetros", async () => {
    const lar = await criarLar();
    await criarRegra(lar, {
      scope: "estabelecimento",
      matchValue: "MERCADO LOTE",
      setCategoryId: categoriaDoLar(lar, "mercado"),
    });
    await inserirComprasEmLote(lar, 100, "MERCADO LOTE");
    const ids = (
      await env.DB.prepare("SELECT id FROM transactions WHERE household_id = ? ORDER BY id")
        .bind(lar.householdId)
        .all<{ id: string }>()
    ).results.map((linha) => linha.id);
    expect(ids).toHaveLength(100);

    const medidor = newMeter();
    const espiado = espiaDeParametros(env.DB);
    const resultado = await processNewTransactions(
      createDb(espiado.env, medidor),
      lar.householdId,
      ids,
      AGORA,
    );

    expect(resultado.categorizedByRule).toHaveLength(100);
    // +1: leitura do matcher de contas fixas (TASK-0406)
    expect(medidor.calls).toBeLessThanOrEqual(3);
    expect(espiado.maiorComando()).toBeLessThanOrEqual(100);
    console.info(
      `[medicao] pipeline 100 transações: calls=${medidor.calls} statements=${medidor.statements} rowsRead=${medidor.rowsRead} rowsWritten=${medidor.rowsWritten} maiorComando=${espiado.maiorComando()}`,
    );
  });

  it("pipeline com 100 transações que casam com uma conta fixa ativa: no máximo 4 chamadas (a leitura e a escrita do matcher)", async () => {
    const lar = await criarLar();
    await env.DB.prepare(
      "INSERT INTO fixed_bills (id, household_id, name, amount_cents, due_day, payment_method, source, match_scope, match_value, remind_3_days) VALUES ('conta-lote', ?, '[TEST] Lote', 1000, NULL, 'cartao', 'marcada', 'estabelecimento', 'CONTA LOTE', 0)",
    )
      .bind(lar.householdId)
      .run();
    await inserirComprasEmLote(lar, 100, "CONTA LOTE");
    const ids = (
      await env.DB.prepare("SELECT id FROM transactions WHERE household_id = ? ORDER BY id")
        .bind(lar.householdId)
        .all<{ id: string }>()
    ).results.map((linha) => linha.id);
    const medidor = newMeter();
    const espiado = espiaDeParametros(env.DB);
    await processNewTransactions(createDb(espiado.env, medidor), lar.householdId, ids, AGORA);
    expect(
      (
        await env.DB.prepare(
          "SELECT COUNT(*) AS n FROM transactions WHERE fixed_bill_id = 'conta-lote'",
        ).first<{
          n: number;
        }>()
      )?.n,
    ).toBe(100);
    expect(medidor.calls).toBeLessThanOrEqual(4);
    expect(espiado.maiorComando()).toBeLessThanOrEqual(100);
  });

  it("gravação de 200 linhas com a regra ativa, inteira (gravação, classificação, ciclo e regras)", async () => {
    const lar = await criarLar();
    await criarRegra(lar, {
      scope: "estabelecimento",
      matchValue: "PADARIA LOTE 200",
      setCategoryId: categoriaDoLar(lar, "mercado"),
    });
    const linhas = Array.from({ length: 200 }, (_, i) =>
      linhaDaImportacao(lar, {
        descricao: i % 2 === 0 ? "PADARIA LOTE 200" : `[TEST] Loja ${i}`,
        amount_cents: -1000 - i,
        local_date: "2026-11-09",
        occurred_at: "2026-11-09T14:00:00.000Z",
      }),
    );
    const medidor = newMeter();
    const espiado = espiaDeParametros(env.DB);
    const { insertedIds } = await ingestTransactions(createDb(espiado.env, medidor), {
      householdId: lar.householdId,
      bankItemId: lar.bankItemId,
      rows: linhas,
      now: AGORA,
    });

    expect(insertedIds).toHaveLength(200);
    expect(await contar("SELECT COUNT(*) AS total FROM transactions WHERE category_id IS NOT NULL")).toBe(
      100,
    );
    expect(medidor.calls).toBeLessThanOrEqual(50);
    expect(espiado.maiorComando()).toBeLessThanOrEqual(100);
    console.info(
      `[medicao] gravação 200 linhas com regra: calls=${medidor.calls} statements=${medidor.statements} rowsRead=${medidor.rowsRead} rowsWritten=${medidor.rowsWritten} maiorComando=${espiado.maiorComando()}`,
    );
  });

  it("o pipeline lê o mesmo número de linhas num lar de 200 e num de 5.000 transações (não cresce com a tabela)", async () => {
    const lar = await criarLar();
    await criarRegra(lar, {
      scope: "estabelecimento",
      matchValue: "PAG*JOSEDASILVA",
      setCategoryId: categoriaDoLar(lar, "servicos"),
    });
    await criarRegra(lar, {
      scope: "destinatario",
      matchValue: "[TEST] MARIA|***.456.789-**",
      setCategoryId: categoriaDoLar(lar, "lazer"),
      createdFrom: "lembrar",
    });
    // Cada medida processa 100 transações novas (50 compras e 50 Pix). O resto do lar são linhas de outras chaves.
    await inserirAlvos(lar, "a1-c", 50, "compra", "PAG*JOSEDASILVA", null, null);
    await inserirAlvos(lar, "a1-p", 50, "pix", "[TEST] Pix", "[TEST] Maria", "***.456.789-**");
    await inserirOutrasLinhas(lar, "o1-", 100);
    await inserirIofs(lar, "a1-i");
    const pequeno = newMeter();
    await processNewTransactions(
      createDb(env.DB, pequeno),
      lar.householdId,
      await idsComPrefixos(["a1-c", "a1-p", "a1-i"]),
      AGORA,
    );

    await inserirOutrasLinhas(lar, "o2-", 4800);
    await inserirAlvos(lar, "a2-c", 50, "compra", "PAG*JOSEDASILVA", null, null);
    await inserirAlvos(lar, "a2-p", 50, "pix", "[TEST] Pix", "[TEST] Maria", "***.456.789-**");
    await inserirIofs(lar, "a2-i");
    const grande = newMeter();
    await processNewTransactions(
      createDb(env.DB, grande),
      lar.householdId,
      await idsComPrefixos(["a2-c", "a2-p", "a2-i"]),
      AGORA,
    );

    // TASK-0802: a herança do tipo (apply.ts) lê a categoria da compra com regra: cerca de 3 linhas a mais por
    // transação (medido: 900 → 1.200 para 100). O que o teste prova é a estabilidade entre lares, abaixo.
    // TASK-0216: cada IOF lê a janela do cartão (medido: 1.229 com os 2 IOFs), até 20 linhas cada.
    expect(pequeno.rowsRead).toBeLessThanOrEqual(12 * 100 + 20 * 2);
    expect(grande.rowsRead).toBeGreaterThanOrEqual(pequeno.rowsRead * 0.95);
    expect(grande.rowsRead).toBeLessThanOrEqual(pequeno.rowsRead * 1.05);
  });
});

async function idsComPrefixos(prefixos: string[]): Promise<string[]> {
  const ids: string[] = [];
  for (const prefixo of prefixos) {
    const r = await env.DB.prepare("SELECT id FROM transactions WHERE id LIKE ? ORDER BY id")
      .bind(`${prefixo}%`)
      .all<{ id: string }>();
    ids.push(...r.results.map((l) => l.id));
  }
  return ids;
}

// Dois IOFs de cartão (TASK-0216) longe das outras linhas: a ligação lê só a janela do cartão, não o lar.
async function inserirIofs(lar: Lar, prefixo: string): Promise<void> {
  await inserirTransacao(lar, {
    id: `${prefixo}1`,
    na: "cartao",
    movement: "compra",
    amountCents: -75,
    descricao: "IOF de compra internacional",
    localDate: "2026-12-20",
  });
  await inserirTransacao(lar, {
    id: `${prefixo}2`,
    na: "cartao",
    movement: "estorno",
    amountCents: 75,
    descricao: "IOF de volta de [TEST] Nuvem",
    localDate: "2026-12-19",
  });
}

async function inserirAlvos(
  lar: Lar,
  prefixo: string,
  quantidade: number,
  tipo: "compra" | "pix",
  descricao: string,
  contraparte: string | null,
  doc: string | null,
): Promise<void> {
  await env.DB.prepare(
    `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
     INSERT INTO transactions (id, household_id, external_id, bank_item_id, card_id, account_id, movement, occurred_at, local_date,
       amount_cents, original_description, establishment_key, counterparty_name, counterparty_doc_masked, last_seen_at)
     SELECT ? || i, ?, ? || i, ?, ?, ?, ?, '2026-11-05T12:00:00.000Z', '2026-11-05', -1000, ?, ?, ?, ?, ? FROM n`,
  )
    .bind(
      quantidade,
      prefixo,
      lar.householdId,
      prefixo,
      lar.bankItemId,
      tipo === "compra" ? lar.cardId : null,
      tipo === "compra" ? null : lar.accountId,
      tipo === "compra" ? "compra" : "pix_enviado",
      descricao,
      descricao.toUpperCase(),
      contraparte,
      doc,
      AGORA,
    )
    .run();
}

// Linhas de outras chaves (não casam com regra nenhuma): o peso do lar.
async function inserirOutrasLinhas(lar: Lar, prefixo: string, quantidade: number): Promise<void> {
  await env.DB.prepare(
    `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
     INSERT INTO transactions (id, household_id, external_id, bank_item_id, card_id, movement, occurred_at, local_date,
       amount_cents, original_description, establishment_key, last_seen_at)
     SELECT ? || i, ?, ? || i, ?, ?, 'compra', '2026-11-05T12:00:00.000Z', '2026-11-05', -1000,
       '[TEST] LOJA ' || i, 'LOJA ' || i, ? FROM n`,
  )
    .bind(quantidade, prefixo, lar.householdId, prefixo, lar.bankItemId, lar.cardId, AGORA)
    .run();
}
