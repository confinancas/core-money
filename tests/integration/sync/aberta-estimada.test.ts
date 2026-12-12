import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createDb } from "../../../src/worker/db/client";
import { newMeter } from "../../../src/worker/db/metered-d1";
import { pluggyFalsoEmMemoria } from "../../../src/worker/dev/pluggy-fake-fetch";
import { startRun } from "../../../src/worker/sync/runs";
import { AGORA, rodar, semearBanco, urlDe } from "./importacao-helpers";

// TASK-0210: cartão cujo Pluggy não manda a data de fechamento (Inter, Mercado Pago, Nubank). A aberta sai da última
// fatura real gravada; sem nenhuma, não há aberta. Pluggy falso sem rede; dados [TEST].

function pluggySemFechamento(): typeof fetch {
  const base = pluggyFalsoEmMemoria(0);
  return async (entrada: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const resposta = await base(entrada, init);
    if (urlDe(entrada).pathname !== "/accounts") return resposta;
    const corpo = (await resposta.json()) as { results: { creditData: Record<string, unknown> | null }[] };
    for (const conta of corpo.results) {
      if (conta.creditData) {
        delete conta.creditData.balanceCloseDate;
        delete conta.creditData.balanceDueDate;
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
  it("sem real gravada não há aberta; depois dela, a aberta é o próximo fechamento no mesmo dia", async () => {
    const banco = await semearBanco();
    const cardId = `${banco.itemId}-cartao`;
    const fetch = pluggySemFechamento();
    const sincroniza = async () => {
      const runId = (await startRun(createDb(env.DB, newMeter()), banco.itemId, "diaria", AGORA)) as string;
      const passos = await rodar(runId, fetch);
      expect(passos.at(-1)?.resultado.tipo).toBe("encerrou");
    };

    // Primeira leitura: a real (fecha 03/10, vence 10/10) só é gravada na fase das faturas, depois da aberta.
    await sincroniza();
    expect(await abertasDo(cardId)).toEqual([]);

    // Segunda: hoje é 10/11, então o próximo dia 3 é 03/12, com o vencimento dois meses depois do da real.
    await sincroniza();
    expect(await abertasDo(cardId)).toEqual([
      { id: `sint:${cardId}:2026-12-03`, closes_on: "2026-12-03", due_on: "2026-12-10" },
    ]);
  });
});
