import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { criarLar, inserirTransacao } from "../helpers/regras";

// TASK-0226: o Itaú manda o pagamento da fatura com a operação OUTROS ("Pagamento PIX", "PAGAMENTO COM SALDO"), e a
// gravação antiga o guardava como estorno. A 0025 corrige o cartão e a saída da conta que pagou, quando o par é único.

const aplicar0025 = async (): Promise<void> => {
  const migracao = env.TEST_MIGRATIONS.find((m) => m.name.startsWith("0025_"));
  expect(migracao).toBeDefined();
  for (const comando of migracao?.queries ?? []) await env.DB.prepare(comando).run();
};

const estadoDe = (id: string) =>
  env.DB.prepare(
    "SELECT movement, movement_original, spend_type, spend_type_source FROM transactions WHERE id = ?",
  )
    .bind(id)
    .first();

const PADRAO = { spendType: "prazeres", spendTypeSource: "padrao" };
const PAGAMENTO = {
  movement: "pagamento_fatura",
  movement_original: null,
  spend_type: null,
  spend_type_source: null,
};
const INTACTA = (movement: string) => ({
  movement,
  movement_original: null,
  spend_type: "prazeres",
  spend_type_source: "padrao",
});

describe("migração 0025: pagamento da fatura do Itaú gravado como estorno", () => {
  it("o cartão vira pagamento; a saída que pagou deixa de ser gasto só com par único e desprotegido", async () => {
    const lar = await criarLar();
    const cartao = { na: "cartao" as const, movement: "estorno", ...PADRAO };

    const pix = await inserirTransacao(lar, {
      ...cartao,
      amountCents: 120_000,
      descricao: "Pagamento PIX",
      localDate: "2026-03-20",
    });
    const saidaDoPix = await inserirTransacao(lar, {
      movement: "pix_enviado",
      amountCents: -120_000,
      descricao: "[TEST] PIX ENVIADO",
      localDate: "2026-03-17",
      ...PADRAO,
    });
    const comSaldo = await inserirTransacao(lar, {
      ...cartao,
      amountCents: 230_000,
      descricao: " PAGAMENTO COM SALDO",
      localDate: "2026-03-25",
    });

    // Dois candidatos do mesmo valor (um já é pagamento, pela R1): o cartão muda, a outra saída não.
    const ambiguo = await inserirTransacao(lar, {
      ...cartao,
      amountCents: 100_000,
      descricao: "Pagamento PIX",
      localDate: "2026-02-10",
    });
    const jaPagamento = await inserirTransacao(lar, {
      movement: "pagamento_fatura",
      movementOriginal: "pix_enviado",
      amountCents: -100_000,
      descricao: "[TEST] PIX A",
      localDate: "2026-02-09",
    });
    const outraSaida = await inserirTransacao(lar, {
      movement: "pix_enviado",
      amountCents: -100_000,
      descricao: "[TEST] PIX B",
      localDate: "2026-02-13",
      ...PADRAO,
    });

    // Fora de alcance: saída a 6 dias, estorno de verdade, linha travada e saída marcada pelo casal.
    const longe = await inserirTransacao(lar, {
      ...cartao,
      amountCents: 200_000,
      descricao: "Pagamento PIX",
      localDate: "2026-09-01",
    });
    const saidaLonge = await inserirTransacao(lar, {
      movement: "pix_enviado",
      amountCents: -200_000,
      descricao: "[TEST] PIX C",
      localDate: "2026-09-07",
      ...PADRAO,
    });
    const cancelamento = await inserirTransacao(lar, {
      ...cartao,
      amountCents: 15_000,
      descricao: "CANC COMPRA INTERNACIONAL",
      localDate: "2026-02-20",
    });
    const meioDoTexto = await inserirTransacao(lar, {
      ...cartao,
      amountCents: 1_000,
      descricao: "[TEST] ESTORNO PAGAMENTO DUPLICADO",
      localDate: "2026-02-21",
    });
    const estornoDeclarado = await inserirTransacao(lar, {
      ...cartao,
      amountCents: 3_000,
      descricao: "Pagamento estornado",
      localDate: "2026-09-12",
    });
    await env.DB.prepare("UPDATE transactions SET provider_operation_type = 'ESTORNO' WHERE id = ?")
      .bind(estornoDeclarado)
      .run();
    const travado = await inserirTransacao(lar, {
      ...cartao,
      amountCents: 5_000,
      descricao: "Pagamento PIX",
      localDate: "2026-09-10",
      movementLocked: 1,
    });
    const doCasal = await inserirTransacao(lar, {
      ...cartao,
      amountCents: 7_000,
      descricao: "Pagamento PIX",
      localDate: "2026-09-20",
    });
    const saidaDoCasal = await inserirTransacao(lar, {
      movement: "pix_enviado",
      amountCents: -7_000,
      descricao: "[TEST] PIX D",
      localDate: "2026-09-20",
      categorizedBy: lar.memberId,
      ...PADRAO,
    });

    await aplicar0025();

    expect(await estadoDe(pix)).toEqual(PAGAMENTO);
    expect(await estadoDe(saidaDoPix)).toEqual({ ...PAGAMENTO, movement_original: "pix_enviado" });
    expect(await estadoDe(comSaldo)).toEqual(PAGAMENTO);

    expect(await estadoDe(ambiguo)).toEqual(PAGAMENTO);
    expect(await estadoDe(jaPagamento)).toMatchObject({
      movement: "pagamento_fatura",
      movement_original: "pix_enviado",
    });
    expect(await estadoDe(outraSaida)).toEqual(INTACTA("pix_enviado"));

    expect(await estadoDe(longe)).toEqual(PAGAMENTO);
    expect(await estadoDe(saidaLonge)).toEqual(INTACTA("pix_enviado"));
    expect(await estadoDe(cancelamento)).toEqual(INTACTA("estorno"));
    expect(await estadoDe(meioDoTexto)).toEqual(INTACTA("estorno"));
    expect(await estadoDe(estornoDeclarado)).toEqual(INTACTA("estorno"));
    expect(await estadoDe(travado)).toEqual(INTACTA("estorno"));
    expect(await estadoDe(doCasal)).toEqual(PAGAMENTO);
    expect(await estadoDe(saidaDoCasal)).toEqual(INTACTA("pix_enviado"));
  });
});
