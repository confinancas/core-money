import { env } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ensureCalendar } from "../../../src/worker/cycle/calendar";
import { createDb } from "../../../src/worker/db/client";
import { newMeter } from "../../../src/worker/db/metered-d1";
import type { Env } from "../../../src/worker/env";
import type { ClienteDeLote } from "../../../src/worker/insights/daily";
import { runMonthlySummaryJob } from "../../../src/worker/reports/ai-summary/job";
import { buildCycleReport } from "../../../src/worker/reports/cycle-report";
import { criarLar, inserirTransacao, type Lar } from "../helpers/regras";

// Resumo do mês pela IA (TASK-1002): D1 local, Anthropic falsa, relógio injetado. Tudo [TEST]. Hoje é 10/11/2026: o
// último ciclo fechado é 2026-09 (11/09 a 10/10); o anterior, 2026-08.
const ambiente = env as unknown as Env;
const AGORA = new Date("2026-11-10T12:00:00.000Z");
const HORA = 3600_000;
const comMedidor = () => createDb(env.DB, newMeter());

afterEach(() => vi.restoreAllMocks());

async function lancar(lar: Lar, ciclo: string, dia: string, cents: number, renda: boolean) {
  const id = await inserirTransacao(
    lar,
    renda
      ? {
          movement: "pix_recebido",
          amountCents: cents,
          descricao: "[TEST] Venda",
          localDate: dia,
          incomeKind: "variavel",
        }
      : { na: "cartao", movement: "compra", amountCents: -cents, descricao: "[TEST] Compra", localDate: dia },
  );
  await env.DB.prepare("UPDATE transactions SET cycle_key = ? WHERE id = ?").bind(ciclo, id).run();
}

// Agosto: entrou 10.000,00, gastou 5.000,00. Setembro: entrou 10.000,00, gastou 4.000,00 (60%, 10 pontos a mais).
async function prepararLar(comAnterior = true, vazio = false): Promise<Lar> {
  const lar = await criarLar();
  await ensureCalendar(comMedidor(), lar.householdId, "2026-08-01", "2026-11-10");
  if (comAnterior) {
    await lancar(lar, "2026-08", "2026-08-20", 1_000_000, true);
    await lancar(lar, "2026-08", "2026-08-25", 500_000, false);
  }
  if (!vazio) {
    await lancar(lar, "2026-09", "2026-09-20", 1_000_000, true);
    await lancar(lar, "2026-09", "2026-09-25", 400_000, false);
  }
  return lar;
}

type Roteiro = { status?: string; resultado?: unknown; falhaAoCriar?: boolean };
type Pedido = { requests: { custom_id: string; params: { messages: { content: string }[] } }[] };

function clienteFalso(roteiro: Roteiro = {}) {
  const chamadas: string[] = [];
  const pedidos: Pedido[] = [];
  const cliente: ClienteDeLote = {
    messages: {
      batches: {
        create: async (p) => {
          chamadas.push("create");
          if (roteiro.falhaAoCriar) throw new Error("fora");
          pedidos.push(p as Pedido);
          return { id: "lote-1" };
        },
        retrieve: async () => {
          chamadas.push("retrieve");
          return { processing_status: roteiro.status ?? "ended" };
        },
        results: async () => {
          chamadas.push("results");
          return (async function* () {
            yield { custom_id: "mes-2026-09", result: roteiro.resultado };
          })();
        },
        cancel: async () => ({}),
      },
    },
  };
  return { cliente, chamadas, pedidos };
}

const sucesso = (resumo: string, analiseTipos = "Tudo no plano.", stop = "end_turn") => ({
  type: "succeeded",
  message: { stop_reason: stop, content: [{ type: "text", text: JSON.stringify({ resumo, analiseTipos }) }] },
});

async function rodar(f: ReturnType<typeof clienteFalso>, agora = AGORA, comChave = true) {
  await runMonthlySummaryJob(ambiente, agora, 4, {
    createClient: () => f.cliente,
    getApiKey: async () =>
      comChave ? { status: "ok" as const, value: "[TEST] chave" } : { status: "ausente" as const },
  });
}

const dadosEnviados = (f: ReturnType<typeof clienteFalso>) =>
  JSON.parse(f.pedidos[0]?.requests[0]?.params.messages[0]?.content ?? "{}").dados;

const lote = (lar: Lar) =>
  env.DB.prepare(
    "SELECT status, attempts, error, batch_id FROM ai_batches WHERE household_id = ? AND purpose = 'resumo_mes' AND cycle_key = '2026-09'",
  )
    .bind(lar.householdId)
    .all<{ status: string; attempts: number; error: string | null; batch_id: string | null }>()
    .then((r) => r.results ?? []);
const insight = (lar: Lar) =>
  env.DB.prepare(
    "SELECT cycle_key, local_date, text, data_json, status FROM insights WHERE household_id = ? AND kind = 'mes'",
  )
    .bind(lar.householdId)
    .all<{ cycle_key: string; local_date: string; text: string; data_json: string; status: string }>()
    .then((r) => r.results ?? []);
const aiSummary = async (lar: Lar) =>
  (await buildCycleReport(comMedidor(), lar.householdId, "2026-09", AGORA))?.aiSummary;

describe("Resumo do mês pela IA", () => {
  it("cenários 1, 7 e 11: envia um lote com os números do código, sem a chave no banco", async () => {
    const lar = await prepararLar();
    const f = clienteFalso({ status: "in_progress" });
    await rodar(f);
    expect(f.chamadas).toEqual(["create"]);
    expect(await lote(lar)).toMatchObject([{ status: "enviado", attempts: 1, batch_id: "lote-1" }]);
    const pedido = f.pedidos[0]?.requests[0];
    expect(pedido?.custom_id).toBe("mes-2026-09");
    expect(pedido?.params).not.toHaveProperty("temperature");
    expect(dadosEnviados(f)).toMatchObject({
      pessoas: 1,
      mes: "setembro",
      guardadoPct: "60%",
      guardadoPctAnterior: "50%",
      variacaoGuardado: "10 pontos",
      entrou: "10.000,00",
    });
    const guardado = await env.DB.prepare("SELECT * FROM ai_batches WHERE household_id = ?")
      .bind(lar.householdId)
      .all();
    expect(JSON.stringify(guardado.results)).not.toContain("[TEST] chave");
  });

  it("cenários 2 e 9: lote em andamento não muda nada, e o segundo disparo não envia outro", async () => {
    const lar = await prepararLar();
    const f = clienteFalso({ status: "in_progress" });
    await rodar(f);
    await rodar(f);
    expect(f.chamadas).toEqual(["create", "retrieve"]);
    expect(await lote(lar)).toMatchObject([{ status: "enviado", attempts: 1 }]);
    expect(await insight(lar)).toEqual([]);
  });

  it("cenário 3: lote termina com números conferidos, grava insights e o relatório mostra", async () => {
    const lar = await prepararLar();
    expect(await aiSummary(lar)).toBeNull();
    const f = clienteFalso({
      resultado: sucesso(
        "Vocês guardaram 60%, 10 pontos a mais que em agosto: 6.000,00.",
        "Gastaram 4.000,00 de 10.000,00.",
      ),
    });
    await rodar(f);
    await rodar(f);
    expect(await lote(lar)).toMatchObject([{ status: "ok", attempts: 1 }]);
    const [linha] = await insight(lar);
    expect(linha).toMatchObject({ cycle_key: "2026-09", local_date: "2026-11-10", status: "pronto" });
    expect(JSON.parse(linha?.data_json ?? "{}")).toMatchObject({
      typesText: "Gastaram 4.000,00 de 10.000,00.",
      model: "claude-opus-5-5",
      batchId: "lote-1",
    });
    expect(await aiSummary(lar)).toEqual({
      text: linha?.text,
      typesText: "Gastaram 4.000,00 de 10.000,00.",
    });
    const g = clienteFalso();
    await rodar(g, new Date(AGORA.getTime() + 7 * HORA));
    expect(g.chamadas).toEqual([]);
  });

  it("cenário 4: número inventado não grava insights e vira erro numero_fora", async () => {
    const lar = await prepararLar();
    const f = clienteFalso({ resultado: sucesso("Vocês gastaram 1.234,00.") });
    await rodar(f);
    await rodar(f);
    expect(await insight(lar)).toEqual([]);
    expect(await lote(lar)).toMatchObject([{ status: "erro", error: "numero_fora" }]);
    expect(await aiSummary(lar)).toBeNull();
  });

  it.each([
    ["refusal", sucesso("x", "y", "refusal"), "refusal"],
    ["max_tokens", sucesso("x", "y", "max_tokens"), "max_tokens"],
    ["errored", { type: "errored" }, "errored"],
    ["expired", { type: "expired" }, "expired"],
    [
      "JSON inválido",
      { type: "succeeded", message: { stop_reason: "end_turn", content: [{ type: "text", text: "{" }] } },
      "json_invalido",
    ],
  ])("cenário 5: %s vira erro e antes de 6 h não reenvia", async (_, resultado, codigo) => {
    const lar = await prepararLar();
    const f = clienteFalso({ resultado });
    await rodar(f);
    await rodar(f);
    expect(await lote(lar)).toMatchObject([{ status: "erro", error: codigo }]);
    expect(await insight(lar)).toEqual([]);
    const g = clienteFalso({ status: "in_progress" });
    await rodar(g);
    expect(g.chamadas).toEqual([]);
  });

  it("cenário 5: depois de 6 h reenvia, e após 3 tentativas para", async () => {
    const lar = await prepararLar();
    const f = clienteFalso({ resultado: { type: "errored" } });
    let agora = AGORA;
    await rodar(f, agora);
    await rodar(f, agora);
    for (const esperado of [2, 3]) {
      agora = new Date(agora.getTime() + 7 * HORA);
      await rodar(f, agora);
      expect((await lote(lar))[0]?.attempts).toBe(esperado);
      await rodar(f, agora);
    }
    const antes = f.chamadas.length;
    agora = new Date(agora.getTime() + 7 * HORA);
    await rodar(f, agora);
    expect(f.chamadas.length).toBe(antes);
    expect(await lote(lar)).toMatchObject([{ status: "erro", attempts: 3 }]);
    expect(await aiSummary(lar)).toBeNull();
  });

  it("cenário 6: ciclo sem renda e sem gasto grava vazio e não envia", async () => {
    const lar = await prepararLar(false, true);
    const f = clienteFalso();
    await rodar(f);
    expect(f.chamadas).toEqual([]);
    expect(await lote(lar)).toMatchObject([{ status: "vazio", attempts: 0 }]);
  });

  it("cenário 8: primeiro ciclo envia com os campos de anterior nulos", async () => {
    await prepararLar(false);
    const f = clienteFalso({ status: "in_progress" });
    await rodar(f);
    expect(dadosEnviados(f)).toMatchObject({
      mesAnterior: null,
      guardadoPctAnterior: null,
      variacaoGuardado: null,
    });
  });

  it("sem chave do Claude: nenhum lote, nenhuma linha e uma só consulta ao D1 (não monta relatório)", async () => {
    const lar = await prepararLar();
    const f = clienteFalso();
    const prepare = vi.spyOn(env.DB, "prepare");
    const batch = vi.spyOn(env.DB, "batch");
    await rodar(f, AGORA, false);
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(batch).not.toHaveBeenCalled();
    prepare.mockRestore();
    batch.mockRestore();
    expect(f.chamadas).toEqual([]);
    expect(await lote(lar)).toEqual([]);
  });

  it("falha ao criar o lote conta a tentativa: espera 6 h e para depois de 3", async () => {
    const lar = await prepararLar();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const f = clienteFalso({ falhaAoCriar: true });
    await rodar(f);
    expect(await lote(lar)).toMatchObject([{ status: "erro", attempts: 1, error: "criar_lote" }]);
    await rodar(f);
    expect(f.chamadas).toEqual(["create"]);
    let agora = AGORA;
    for (const esperado of [2, 3]) {
      agora = new Date(agora.getTime() + 7 * HORA);
      await rodar(f, agora);
      expect((await lote(lar))[0]?.attempts).toBe(esperado);
    }
    agora = new Date(agora.getTime() + 7 * HORA);
    await rodar(f, agora);
    expect(f.chamadas).toEqual(["create", "create", "create"]);
    expect(await lote(lar)).toMatchObject([{ status: "erro", attempts: 3, error: "criar_lote" }]);
  });

  it("o texto some se os totais do ciclo mudarem depois de gravado", async () => {
    const lar = await prepararLar();
    const f = clienteFalso({ resultado: sucesso("Vocês guardaram 60%.", "Gastaram 4.000,00.") });
    await rodar(f);
    await rodar(f);
    expect(await aiSummary(lar)).not.toBeNull();
    await lancar(lar, "2026-09", "2026-09-26", 10_000, false);
    expect(await aiSummary(lar)).toBeNull();
  });
});
