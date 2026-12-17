import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createDb } from "../../../src/worker/db/client";
import { newMeter } from "../../../src/worker/db/metered-d1";
import { pluggyFalsoEmMemoria } from "../../../src/worker/dev/pluggy-fake-fetch";
import { startRun } from "../../../src/worker/sync/runs";
import { AGORA, rodar, semearBanco, urlDe } from "./importacao-helpers";

// TASK-0210: cartão cujo Pluggy não manda a data de fechamento (Inter, Mercado Pago, Nubank). A aberta sai da última
// fatura real: a gravada ou, no banco recém-conectado, a que chega na fase das faturas (TASK-0224). Pluggy falso sem rede; dados [TEST].

// Sem fechamento no cartão. comVencimento mantém o balanceDueDate do cartão e tira o billClosingDate das faturas reais.
function pluggySemFechamento(comVencimento = false): typeof fetch {
  const base = pluggyFalsoEmMemoria(0);
  return async (entrada: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const resposta = await base(entrada, init);
    const caminho = urlDe(entrada).pathname;
    if (caminho === "/bills" && comVencimento) {
      const corpo = (await resposta.json()) as { results: Record<string, unknown>[] };
      for (const fatura of corpo.results) delete fatura.billClosingDate;
      return new Response(JSON.stringify(corpo), { headers: { "content-type": "application/json" } });
    }
    if (caminho !== "/accounts") return resposta;
    const corpo = (await resposta.json()) as { results: { creditData: Record<string, unknown> | null }[] };
    for (const conta of corpo.results) {
      if (conta.creditData) {
        delete conta.creditData.balanceCloseDate;
        if (!comVencimento) delete conta.creditData.balanceDueDate;
      }
    }
    return new Response(JSON.stringify(corpo), { headers: { "content-type": "application/json" } });
  };
}

const abertasDo = async (cardId: string) =>
  (
    await env.DB.prepare("SELECT id, closes_on, due_on FROM bills WHERE card_id = ? AND status = 'aberta'")
      .bind(cardId)
      .all<{ id: string; closes_on: string; due_on: string | null }>()
  ).results;

describe("aberta estimada pela última fatura real (TASK-0210)", () => {
  it("já na primeira leitura, a aberta é o próximo fechamento no mesmo dia da real, com o saldo do cartão", async () => {
    const banco = await semearBanco();
    const cardId = `${banco.itemId}-cartao`;
    const fetch = pluggySemFechamento();
    const sincroniza = async () => {
      const runId = (await startRun(createDb(env.DB, newMeter()), banco.itemId, "diaria", AGORA)) as string;
      const passos = await rodar(runId, fetch);
      expect(passos.at(-1)?.resultado.tipo).toBe("encerrou");
    };

    // A real fecha 03/10 e vence 10/10. Hoje é 10/11, então o próximo dia 3 é 03/12, com o vencimento dois meses depois.
    const valor = () =>
      env.DB.prepare("SELECT amount_cents FROM bills WHERE card_id = ? AND status = 'aberta'")
        .bind(cardId)
        .first<{ amount_cents: number }>();
    const esperada = [{ id: `sint:${cardId}:2026-12-03`, closes_on: "2026-12-03", due_on: "2026-12-10" }];
    await sincroniza();
    expect(await abertasDo(cardId)).toEqual(esperada);
    const naPrimeira = await valor();
    expect(naPrimeira?.amount_cents).toBeGreaterThan(0);

    // Na segunda, quem estima é a fase inicio: o resultado é o mesmo.
    await sincroniza();
    expect(await abertasDo(cardId)).toEqual(esperada);
    expect(await valor()).toEqual(naPrimeira);
  });

  it("com o vencimento do cartão e a real sem fechamento, a real fecha 7 dias antes do vencimento, sempre", async () => {
    const banco = await semearBanco();
    const cardId = `${banco.itemId}-cartao`;
    const fetch = pluggySemFechamento(true);
    const fechamentosDasReais = async () =>
      (
        await env.DB.prepare(
          "SELECT closes_on FROM bills WHERE card_id = ? AND substr(id, 1, 5) <> 'sint:' ORDER BY closes_on",
        )
          .bind(cardId)
          .all<{ closes_on: string }>()
      ).results.map((linha) => linha.closes_on);

    for (let vez = 0; vez < 2; vez++) {
      const runId = (await startRun(createDb(env.DB, newMeter()), banco.itemId, "diaria", AGORA)) as string;
      await rodar(runId, fetch);
      // A real vence 10/10: sem fechamento dela, 03/10. O intervalo não sai da aberta estimada (03/12 a 10/11).
      expect(await fechamentosDasReais()).toEqual(["2026-10-03"]);
    }
    expect((await abertasDo(cardId)).map((aberta) => aberta.closes_on)).toEqual(["2026-12-03"]);
  });
});
