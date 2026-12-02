import { env } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ensureCalendar } from "../../../src/worker/cycle/calendar";
import { createDb } from "../../../src/worker/db/client";
import { newMeter } from "../../../src/worker/db/metered-d1";
import type { Env } from "../../../src/worker/env";
import { type ClienteDeLote, runDailyInsight } from "../../../src/worker/insights/daily";
import { criarLar, criarOutroLar, inserirTransacao, type Lar } from "../helpers/regras";

// Insight do dia (TASK-0703): D1 local, Anthropic falsa, relógio injetado. Tudo [TEST]. Hoje é 10/11/2026, último dia do
// ciclo 2026-10; renda de 10.000,00 no ciclo anterior dá limite de 6.500,00 (65%).
const ambiente = env as unknown as Env;
const hora = (h: string) => new Date(`2026-11-10T${h}:00.000Z`); // São Paulo = UTC - 3
const as0705 = hora("10:05");
const as0720 = hora("10:20");
const as0800 = hora("11:00");
const as0900 = hora("12:00");

afterEach(() => vi.restoreAllMocks());

const comMedidor = () => createDb(env.DB, newMeter());

async function prepararLar(gastoCents: number, gastoAnteriorCents = 0): Promise<Lar> {
  const lar = await criarLar();
  await ensureCalendar(comMedidor(), lar.householdId, "2026-09-15", "2026-11-10");
  const renda = await inserirTransacao(lar, {
    movement: "pix_recebido",
    amountCents: 1_000_000,
    descricao: "[TEST] Venda",
    localDate: "2026-09-20",
    incomeKind: "variavel",
  });
  await env.DB.prepare("UPDATE transactions SET cycle_key = '2026-09' WHERE id = ?").bind(renda).run();
  const gasta = async (valor: number, data: string, ciclo: string) => {
    if (valor === 0) return;
    const id = await inserirTransacao(lar, {
      na: "cartao",
      movement: "compra",
      amountCents: -valor,
      descricao: "[TEST] Compra",
      localDate: data,
    });
    await env.DB.prepare("UPDATE transactions SET cycle_key = ? WHERE id = ?").bind(ciclo, id).run();
  };
  await gasta(gastoAnteriorCents, "2026-09-25", "2026-09");
  await gasta(gastoCents, "2026-11-01", "2026-10");
  return lar;
}

type Roteiro = {
  falhaAoCriar?: boolean;
  status?: string;
  resultado?: unknown;
};

function clienteFalso(roteiro: Roteiro = {}) {
  const chamadas: string[] = [];
  const pedidos: unknown[] = [];
  const cliente: ClienteDeLote = {
    messages: {
      batches: {
        create: async (p) => {
          chamadas.push("create");
          if (roteiro.falhaAoCriar) throw new Error("fora");
          pedidos.push(p);
          return { id: "batch-1" };
        },
        retrieve: async () => {
          chamadas.push("retrieve");
          return { processing_status: roteiro.status ?? "ended" };
        },
        results: async (id) => {
          chamadas.push("results");
          const customId = (pedidos[0] as { requests: { custom_id: string }[] } | undefined)?.requests[0]
            ?.custom_id;
          return (async function* () {
            yield { custom_id: customId ?? id, result: roteiro.resultado };
          })();
        },
        cancel: async () => {
          chamadas.push("cancel");
          return {};
        },
      },
    },
  };
  return { cliente, chamadas, pedidos };
}

const sucesso = (texto: string, stop = "end_turn") => ({
  type: "succeeded",
  message: { stop_reason: stop, content: [{ type: "text", text: JSON.stringify({ texto }) }] },
});

const chaveOk = async () => ({ status: "ok" as const, value: "[TEST] chave" });
const semChave = async () => ({ status: "ausente" as const });

async function rodar(agora: Date, falso: ReturnType<typeof clienteFalso>, comChave = true, maxCalls = 6) {
  await runDailyInsight(ambiente, agora, maxCalls, {
    createClient: () => falso.cliente,
    getApiKey: comChave ? chaveOk : semChave,
  });
}

const linha = (lar: Lar) =>
  env.DB.prepare(
    "SELECT status, text, alert, batch_id, notified_at FROM insights WHERE household_id = ? AND kind = 'dia'",
  )
    .bind(lar.householdId)
    .all<{
      status: string;
      text: string | null;
      alert: number;
      batch_id: string | null;
      notified_at: string | null;
    }>()
    .then((r) => r.results ?? []);

const notificacoes = (lar: Lar) =>
  env.DB.prepare(
    "SELECT title, body, link, dedupe_key FROM notifications WHERE household_id = ? AND kind = 'insight'",
  )
    .bind(lar.householdId)
    .all<{ title: string; body: string; link: string; dedupe_key: string }>()
    .then((r) => r.results ?? []);

describe("Insight do dia", () => {
  it("caminho feliz: lote às 07:05, texto da IA às 07:20 sem aviso, aviso às 08:00", async () => {
    const lar = await prepararLar(400_000);
    const f = clienteFalso({ resultado: sucesso("Vocês gastaram {gasto_ciclo} do ciclo de {mes_ciclo}.") });

    await rodar(as0705, f);
    expect(f.chamadas).toEqual(["create"]);
    expect(await linha(lar)).toMatchObject([{ status: "pendente", text: null, batch_id: "batch-1" }]);

    await rodar(as0720, f);
    expect(f.chamadas).toEqual(["create", "retrieve", "results"]);
    const [pronto] = await linha(lar);
    expect(pronto).toMatchObject({
      status: "pronto",
      text: "Vocês gastaram 4.000,00 do ciclo de outubro.",
      notified_at: null,
    });
    expect(await notificacoes(lar)).toEqual([]);

    await rodar(as0800, f);
    const notas = await notificacoes(lar);
    expect(notas).toEqual([
      { title: "Insight do dia", body: pronto?.text, link: "/inicio", dedupe_key: "insight:2026-11-10" },
    ]);
    expect((await linha(lar))[0]?.notified_at).not.toBeNull();
  });

  it("alerta: ritmo +28% vira alert 1 e o título do aviso muda; +5% não alerta", async () => {
    const alto = await prepararLar(640_000, 500_000);
    const f = clienteFalso({ resultado: sucesso("O ritmo está {ritmo_pct} {ritmo_sentido}.") });
    await rodar(as0800, f);
    await rodar(as0800, f);
    expect(await linha(alto)).toMatchObject([{ alert: 1, text: "O ritmo está 28% acima." }]);
    expect((await notificacoes(alto))[0]?.title).toBe("Insight do dia: o ritmo subiu");
  });

  it("ritmo +5% não alerta", async () => {
    const lar = await prepararLar(525_000, 500_000);
    const f = clienteFalso({ resultado: sucesso("{ritmo_pct}") });
    await rodar(as0800, f);
    expect((await linha(lar))[0]?.alert).toBe(0);
  });

  it.each([
    ["número escrito pela IA", sucesso("Gastaram 6.410 no ciclo.")],
    ["chave desconhecida", sucesso("Gasto {gasto_total}.")],
    ["markdown", sucesso("**Atenção** {gasto_ciclo}")],
    ["refusal", sucesso("{gasto_ciclo}", "refusal")],
    ["max_tokens", sucesso("{gasto_ciclo}", "max_tokens")],
    ["errored", { type: "errored" }],
    ["expired", { type: "expired" }],
  ])("%s: texto de reserva, com notificação", async (_, resultado) => {
    const lar = await prepararLar(400_000);
    const f = clienteFalso({ resultado });
    await rodar(as0800, f);
    await rodar(as0800, f);
    expect(await linha(lar)).toMatchObject([
      {
        status: "modelo",
        text: "4.000,00 gastos no ciclo até agora, 62% do limite. Hoje dá para gastar 2.500,00.",
      },
    ]);
    expect(await notificacoes(lar)).toHaveLength(1);
  });

  it("API fora: tenta de novo e às 09:00 grava o texto de reserva", async () => {
    const lar = await prepararLar(400_000);
    const f = clienteFalso({ falhaAoCriar: true });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await rodar(as0705, f);
    await rodar(as0720, f);
    expect(f.chamadas).toEqual(["create", "create"]);
    expect(await linha(lar)).toEqual([]);
    await rodar(as0900, f);
    expect(await linha(lar)).toMatchObject([{ status: "modelo", batch_id: null }]);
    expect(f.chamadas).toHaveLength(2);
  });

  it("lote lento: às 09:00 cancela e grava o texto de reserva", async () => {
    const lar = await prepararLar(400_000);
    const f = clienteFalso({ status: "in_progress" });
    await rodar(as0705, f);
    await rodar(as0720, f);
    expect(await linha(lar)).toMatchObject([{ status: "pendente" }]);
    await rodar(as0900, f);
    expect(f.chamadas).toEqual(["create", "retrieve", "retrieve", "cancel"]);
    expect(await linha(lar)).toMatchObject([{ status: "modelo" }]);
    expect(await notificacoes(lar)).toHaveLength(1);
  });

  it("sem chave do Claude: direto o texto de reserva, sem chamar a API", async () => {
    const lar = await prepararLar(400_000);
    const f = clienteFalso();
    await rodar(as0705, f, false);
    expect(f.chamadas).toEqual([]);
    expect(await linha(lar)).toMatchObject([{ status: "modelo", notified_at: null }]);
  });

  it("cron duas vezes: um lote e uma notificação só", async () => {
    const lar = await prepararLar(400_000);
    const f = clienteFalso({ resultado: sucesso("{gasto_ciclo}") });
    await rodar(as0705, f);
    await rodar(as0705, f);
    expect(f.chamadas.filter((c) => c === "create")).toHaveLength(1);
    await rodar(as0800, f);
    await rodar(as0800, f);
    await rodar(as0900, f);
    expect(await linha(lar)).toHaveLength(1);
    expect(await notificacoes(lar)).toHaveLength(1);
  });

  it("preferência desligada: o texto existe, a notificação não", async () => {
    const lar = await prepararLar(400_000);
    await env.DB.prepare(
      "INSERT INTO notification_prefs (household_id, kind, enabled) VALUES (?, 'insight', 0)",
    )
      .bind(lar.householdId)
      .run();
    const f = clienteFalso();
    await rodar(as0800, f, false);
    expect(await linha(lar)).toMatchObject([{ status: "modelo" }]);
    expect((await linha(lar))[0]?.notified_at).not.toBeNull();
    expect(await notificacoes(lar)).toEqual([]);
  });

  it("sem dados (limite 0): nada é criado", async () => {
    const lar = await criarLar();
    await ensureCalendar(comMedidor(), lar.householdId, "2026-09-15", "2026-11-10");
    const f = clienteFalso();
    await rodar(as0800, f);
    expect(f.chamadas).toEqual([]);
    expect(await linha(lar)).toEqual([]);
  });

  it("fora da janela do dia (antes das 07:00 e depois das 22:00): nada acontece", async () => {
    const lar = await prepararLar(400_000);
    const f = clienteFalso();
    await rodar(hora("09:59"), f);
    await rodar(new Date("2026-11-11T01:30:00.000Z"), f);
    expect(f.chamadas).toEqual([]);
    expect(await linha(lar)).toEqual([]);
  });

  it("respeita maxCalls e isola os lares", async () => {
    const a = await prepararLar(400_000);
    const outro = await criarOutroLar();
    const f = clienteFalso();
    await rodar(as0705, f, true, 1);
    expect(f.chamadas).toEqual(["create"]);
    expect((await linha(a)).length + (await linha(outro as unknown as Lar)).length).toBe(1);
  });

  it("nenhum console recebe texto, valor ou chave", async () => {
    await prepararLar(400_000);
    const erro = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const aviso = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    await rodar(as0705, clienteFalso({ falhaAoCriar: true }));
    const saida = JSON.stringify([...erro.mock.calls, ...aviso.mock.calls, ...log.mock.calls]);
    expect(saida).not.toMatch(/chave|4\.000|\[TEST\]/);
  });
});
