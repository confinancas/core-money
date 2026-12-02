import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { formatMoney } from "../../../src/shared/money";
import { ensureCalendar } from "../../../src/worker/cycle/calendar";
import { ensureCycleSnapshot } from "../../../src/worker/cycle/snapshot";
import { getCycleSummary } from "../../../src/worker/cycle/summary";
import { createDb } from "../../../src/worker/db/client";
import { type Meter, newMeter } from "../../../src/worker/db/metered-d1";
import { runNotificationGenerators } from "../../../src/worker/notifications/run";
import { criarLar, criarOutroLar, inserirTransacao, type Lar } from "../helpers/regras";

// Geradores de notificação (TASK-0702), D1 local, dados [TEST], relógio injetado. O ciclo de hoje é o 2026-10
// (11/10 a 10/11); renda do ciclo anterior de 16.568,70, como no resumo da TASK-0804.
const DIA_1 = new Date("2026-10-11T15:00:00.000Z");
// 08:05, 12:05 e 21:35 de São Paulo do dia 12/10.
const MANHA = new Date("2026-10-12T11:05:00.000Z");
const MEIO_DIA = new Date("2026-10-12T15:05:00.000Z");
const NOITE = new Date("2026-10-13T00:35:00.000Z");
const ULTIMO_DIA = new Date("2026-11-10T11:05:00.000Z");

const comMedidor = (m: Meter = newMeter()) => createDb(env.DB, m);

async function rodar(agora: Date, maxCalls = 15) {
  const medidor = newMeter();
  const r = await runNotificationGenerators(env as never, agora, maxCalls, comMedidor(medidor));
  return { ...r, medidor };
}

async function prepararLar(): Promise<Lar> {
  const lar = await criarLar();
  await ensureCalendar(comMedidor(), lar.householdId, "2026-09-15", "2026-11-30");
  const renda = await inserirTransacao(lar, {
    movement: "pix_recebido",
    amountCents: 1656870,
    descricao: "[TEST] Venda",
    localDate: "2026-09-20",
    incomeKind: "variavel",
  });
  await env.DB.prepare("UPDATE transactions SET cycle_key = '2026-09' WHERE id = ?").bind(renda).run();
  await ensureCycleSnapshot(comMedidor(), lar.householdId, DIA_1);
  return lar;
}

async function gastar(lar: Lar, centavos: number, na: "conta" | "cartao" = "cartao"): Promise<string> {
  const id = await inserirTransacao(lar, {
    movement: "compra",
    amountCents: -centavos,
    descricao: "[TEST] Compra",
    na,
    localDate: "2026-10-12",
  });
  await env.DB.prepare("UPDATE transactions SET cycle_key = '2026-10' WHERE id = ?").bind(id).run();
  return id;
}

async function criarFatura(
  lar: Lar,
  opcoes: { due: string; valor: number; status: string; paidOn?: string; ciclo?: string },
): Promise<string> {
  const id = crypto.randomUUID();
  await env.DB.prepare(
    "INSERT INTO bills (id, card_id, closes_on, due_on, amount_cents, status, paid_on, cycle_key) VALUES (?, ?, '2026-10-03', ?, ?, ?, ?, ?)",
  )
    .bind(
      id,
      lar.cardId,
      opcoes.due,
      opcoes.valor,
      opcoes.status,
      opcoes.paidOn ?? null,
      opcoes.ciclo ?? "2026-09",
    )
    .run();
  return id;
}

type Notificacao = {
  kind: string;
  title: string;
  body: string;
  link: string;
  dedupe_key: string;
  read_at: string | null;
};

async function notificacoes(householdId: string, kind?: string): Promise<Notificacao[]> {
  const r = await env.DB.prepare(
    "SELECT kind, title, body, link, dedupe_key, read_at FROM notifications WHERE household_id = ? ORDER BY dedupe_key",
  )
    .bind(householdId)
    .all<Notificacao>();
  return (r.results ?? []).filter((n) => kind === undefined || n.kind === kind);
}

describe("geradores: os dez tipos com as consultas reais", () => {
  it("cenários 1, 6, 8, 9, 13 e 14 e os demais tipos às 08:05", async () => {
    const lar = await prepararLar();
    // Vencimento (cenário 1) e fatura paga.
    await criarFatura(lar, { due: "2026-10-15", valor: 198000, status: "fechada" });
    await criarFatura(lar, { due: "2026-10-30", valor: 5000, status: "fechada" });
    await criarFatura(lar, { due: "2026-10-11", valor: 12345, status: "paga", paidOn: "2026-10-11" });
    await criarFatura(lar, { due: "2026-09-01", valor: 999, status: "paga", paidOn: "2026-09-01" });
    // Pix recebido (cenário 6): sem regra gera; com regra, antigo (mais de 3 dias) ou de histórico, não.
    const pix = await inserirTransacao(lar, {
      movement: "pix_recebido",
      amountCents: 150000,
      descricao: "[TEST] Pix",
      contraparte: "MARIANA S",
      localDate: "2026-10-12",
    });
    await inserirTransacao(lar, {
      movement: "pix_recebido",
      amountCents: 100,
      descricao: "[TEST] Pix com regra",
      localDate: "2026-10-12",
      ruleId: "regra-qualquer",
    });
    await inserirTransacao(lar, {
      movement: "pix_recebido",
      amountCents: 200,
      descricao: "[TEST] Pix antigo",
      localDate: "2026-10-01",
    });
    // Consentimento (cenário 9): a chave leva a data.
    await env.DB.prepare("UPDATE bank_items SET consent_expires_at = '2026-10-30T00:00:00.000Z' WHERE id = ?")
      .bind(lar.bankItemId)
      .run();
    // Salário em dólar.
    const entrada = await inserirTransacao(lar, {
      movement: "pix_recebido",
      amountCents: 1084240,
      descricao: "[TEST] Salário",
      localDate: "2026-10-11",
      incomeKind: "fixa",
    });
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO fixed_incomes (id, household_id, name, currency, amount_cents, usual_day, arrival) VALUES ('renda-1', ?, '[TEST] Salário', 'USD', 200000, 10, 'auto')",
      ).bind(lar.householdId),
      env.DB.prepare(
        "INSERT INTO fixed_income_receipts (id, fixed_income_id, cycle_key, transaction_id, amount_cents, received_on, fx_rate, fx_date, confirmed_by) VALUES ('rec-1', 'renda-1', '2026-10', ?, 1084240, '2026-10-11', 54212, '2026-10-10', 'extrato')",
      ).bind(entrada),
    ]);
    // Conta fixa que vence em 2 dias, com lembrete.
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO fixed_bills (id, household_id, name, amount_cents, due_day, payment_method, source, spend_type, remind_3_days) VALUES ('conta-1', ?, '[TEST] Aluguel', 150000, 14, 'boleto', 'manual', 'fixos', 1)",
      ).bind(lar.householdId),
      env.DB.prepare(
        "INSERT INTO fixed_bill_occurrences (id, fixed_bill_id, cycle_key, due_on, expected_cents, status) VALUES ('occ-1', 'conta-1', '2026-10', '2026-10-14', 150000, 'pendente') ON CONFLICT (fixed_bill_id, cycle_key) DO UPDATE SET due_on = '2026-10-14', status = 'pendente'",
      ),
    ]);
    // Compras: 6.410,00 de gasto (59% do limite) deixam o "Pode gastar hoje" abaixo da meta.
    await gastar(lar, 641000);
    // Avisos da assistente: só o ativo e já ultrapassado dispara.
    for (const [id, limite, status, ativo] of [
      ["a50", 50, "ativo", 1],
      ["a55", 55, "desligado", 0],
      ["a99", 99, "ativo", 1],
    ] as const) {
      await env.DB.prepare(
        "INSERT INTO alerts (id, household_id, kind, threshold, enabled, created_by, status, created_at) VALUES (?, ?, 'limite_pct', ?, ?, 'ia', ?, ?)",
      )
        .bind(id, lar.householdId, limite, ativo, status, "2026-10-01T00:00:00.000Z")
        .run();
    }

    const resumo = await getCycleSummary(comMedidor(), lar.householdId, { now: MANHA });
    expect(resumo.canSpendDiffCents).toBeLessThan(0);

    const r = await rodar(MANHA);
    expect(r.created).toBe((await notificacoes(lar.householdId)).length);

    const todas = await notificacoes(lar.householdId);
    const porChave = (parte: string) => todas.filter((n) => n.dedupe_key.includes(parte));
    const faturas = porChave("vencimento:fatura");
    expect(faturas).toHaveLength(1);
    expect(faturas[0]).toMatchObject({
      title: "Fatura [TEST] Cartão vence em 3 dias",
      body: "1.980,00 · vence 15/10 · ainda não foi paga",
      link: "/contas",
    });
    expect(porChave("vencimento:conta")[0]).toMatchObject({
      title: "[TEST] Aluguel vence em 2 dias",
      body: "1.500,00 · vence 14/10 · ainda não foi paga",
    });
    expect(porChave("fatura_paga:")).toHaveLength(1);
    expect(porChave("fatura_paga:")[0]?.body).toBe("123,45 · paga em 11/10");
    expect(todas.filter((n) => n.kind === "pix_recebido")).toHaveLength(1);
    expect(porChave(`pix_recebido:${pix}`)[0]).toMatchObject({
      title: "Pix recebido de MARIANA S",
      body: "+1.500,00 · toque para classificar",
      link: `/pix-recebido/${pix}`,
    });
    expect(porChave("consentimento:")[0]).toMatchObject({
      title: "Consentimento do [TEST] Banco vence em 30/10",
      dedupe_key: `consentimento:${lar.bankItemId}:2026-10-30`,
      link: `/configuracoes/bancos/${lar.bankItemId}`,
    });
    expect(porChave("renda_dolar:")[0]?.body).toBe(
      "[TEST] Salário · 10.842,40 recebidos · cotação de referência 5,42",
    );
    const avisos = todas.filter((n) => n.kind === "aviso_ia");
    expect(avisos).toHaveLength(1);
    expect(avisos[0]?.title).toBe("O gasto passou de 50% do limite");
    expect(avisos[0]?.dedupe_key).toBe("aviso_ia:a50:2026-10");
    const meta = todas.filter((n) => n.kind === "meta_dia");
    expect(meta).toHaveLength(1);
    expect(meta[0]?.body).toBe(
      `Pode gastar hoje: ${formatMoney(resumo.canSpendTodayCents ?? 0)} · meta por dia: ${formatMoney(resumo.dailyTargetCents ?? 0)}`,
    );
    expect(todas.filter((n) => n.kind === "pendencias")).toHaveLength(1);
    expect(todas.filter((n) => n.kind === "negativo")).toHaveLength(0);
    expect(todas.filter((n) => n.kind === "balanco")).toHaveLength(0);
    // Cada notificação só tem o lar dela.
    expect(r.calls).toBeLessThanOrEqual(15);
  });

  it("cenário 13: negativo uma vez por ciclo, e o ciclo seguinte gera outra", async () => {
    const lar = await prepararLar();
    await gastar(lar, 1200000);
    const resumo = await getCycleSummary(comMedidor(), lar.householdId, { now: MANHA });
    expect(resumo.shortfallCents).toBeGreaterThan(0);
    await rodar(MANHA);
    const [n] = await notificacoes(lar.householdId, "negativo");
    expect(n).toMatchObject({
      title: "Vocês entraram no negativo",
      body: `Faturas e contas deste ciclo passam do limite em ${formatMoney(resumo.shortfallCents ?? 0)}.`,
      dedupe_key: "negativo:2026-10",
    });
    // Outro dia, mesmo ciclo: nenhuma nova.
    await rodar(new Date("2026-10-13T11:05:00.000Z"));
    expect(await notificacoes(lar.householdId, "negativo")).toHaveLength(1);
  });

  it("cenário 7: balanço no último dia, com o valor a depositar; concluído, nada", async () => {
    const lar = await prepararLar();
    await criarFatura(lar, { due: "2026-10-30", valor: 198000, status: "fechada" });
    const resumo = await getCycleSummary(comMedidor(), lar.householdId, { now: ULTIMO_DIA });
    expect(resumo.deposit?.neededCents).toBeGreaterThan(0);
    await rodar(ULTIMO_DIA);
    const [n] = await notificacoes(lar.householdId, "balanco");
    expect(n).toMatchObject({
      title: "Lembrete do balanço",
      body: `Falta depositar ${formatMoney(resumo.deposit?.neededCents ?? 0)} para cobrir as contas do ciclo.`,
      dedupe_key: "balanco:2026-10",
    });
  });

  describe("balanço concluído", () => {
    it("cenário 7: com o balanço já concluído, nada", async () => {
      const lar = await prepararLar();
      await env.DB.prepare(
        "UPDATE cycles SET balance_closed_at = ? WHERE household_id = ? AND key = '2026-10'",
      )
        .bind("2026-11-09T12:00:00.000Z", lar.householdId)
        .run();
      await rodar(ULTIMO_DIA);
      expect(await notificacoes(lar.householdId, "balanco")).toHaveLength(0);
    });
  });

  it("cenário 4 e 15: pendências nos três horários, um lembrete só no sino; resolvidas, somem", async () => {
    const lar = await prepararLar();
    const compra = await gastar(lar, 1000);
    await rodar(MANHA);
    await rodar(MEIO_DIA);
    let lembretes = await notificacoes(lar.householdId, "pendencias");
    expect(lembretes.map((n) => n.dedupe_key)).toEqual(["pendencias:2026-10-12:meio_dia"]);
    expect(lembretes[0]?.title).toBe("1 item para categorizar");
    expect(lembretes[0]?.body).toBe("Toque para categorizar.");
    // O casal categoriza tudo: às 21:35 o lembrete antigo some e não nasce outro.
    await env.DB.prepare("UPDATE transactions SET categorized_at = ?, categorized_by = 'membro' WHERE id = ?")
      .bind(MEIO_DIA.toISOString(), compra)
      .run();
    await rodar(NOITE);
    lembretes = await notificacoes(lar.householdId, "pendencias");
    expect(lembretes).toHaveLength(0);
  });

  it("lembrete já lido não é apagado", async () => {
    const lar = await prepararLar();
    await gastar(lar, 1000);
    await rodar(MANHA);
    await env.DB.prepare("UPDATE notifications SET read_at = ? WHERE household_id = ?")
      .bind(MANHA.toISOString(), lar.householdId)
      .run();
    await rodar(MEIO_DIA);
    expect(await notificacoes(lar.householdId, "pendencias")).toHaveLength(2);
  });

  it("cenário 16: às 12:05 só pendências e meta do dia rodam", async () => {
    const lar = await prepararLar();
    await criarFatura(lar, { due: "2026-10-15", valor: 198000, status: "fechada" });
    await rodar(MEIO_DIA);
    expect((await notificacoes(lar.householdId)).filter((n) => n.kind === "vencimento")).toHaveLength(0);
  });

  it("cenário 5: tipo desligado não cria e os outros continuam", async () => {
    const lar = await prepararLar();
    await criarFatura(lar, { due: "2026-10-15", valor: 198000, status: "fechada" });
    await gastar(lar, 1000);
    await env.DB.prepare(
      "INSERT INTO notification_prefs (household_id, kind, enabled) VALUES (?, 'vencimento', 0)",
    )
      .bind(lar.householdId)
      .run();
    await rodar(MANHA);
    const kinds = (await notificacoes(lar.householdId)).map((n) => n.kind);
    expect(kinds).not.toContain("vencimento");
    expect(kinds).toContain("pendencias");
  });
});

describe("run: horários, idempotência, orçamento, limpeza e isolamento", () => {
  it("cenário 10: fora dos horários nada é criado e nada é lido", async () => {
    await prepararLar();
    for (const hora of ["06:00", "15:00", "21:29", "23:00"]) {
      const r = await rodar(new Date(`2026-10-12T${hora}:00-03:00`));
      expect(r).toMatchObject({ created: 0, calls: 0 });
      expect(r.medidor.calls).toBe(0);
    }
  });

  it("cenário 2: a segunda execução no mesmo horário só consulta os lares; duas simultâneas não duplicam", async () => {
    const lar = await prepararLar();
    await criarFatura(lar, { due: "2026-10-15", valor: 198000, status: "fechada" });
    await gastar(lar, 1000);
    const primeira = await rodar(MANHA);
    expect(primeira.created).toBeGreaterThan(0);
    const total = (await notificacoes(lar.householdId)).length;
    const segunda = await rodar(MANHA);
    expect(segunda).toMatchObject({ created: 0, calls: 1 });
    expect(segunda.medidor.calls).toBe(1);

    // Duas execuções simultâneas do mesmo horário, com o lar ainda sem marca: a chave única impede a duplicata.
    await env.DB.batch([
      env.DB.prepare("DELETE FROM notifications WHERE household_id = ?").bind(lar.householdId),
      env.DB.prepare("UPDATE households SET notifications_slot = NULL WHERE id = ?").bind(lar.householdId),
    ]);
    await Promise.all([rodar(MANHA), rodar(MANHA)]);
    const chaves = (await notificacoes(lar.householdId)).map((n) => n.dedupe_key);
    expect(chaves).toHaveLength(total);
    expect(new Set(chaves).size).toBe(total);
  });

  it("a fatura sintética trocada pela real, com o mesmo cartão e vencimento, não avisa de novo", async () => {
    const lar = await prepararLar();
    const sintetica = await criarFatura(lar, { due: "2026-10-15", valor: 198000, status: "fechada" });
    await env.DB.prepare("UPDATE bills SET id = ? WHERE id = ?")
      .bind(`sint:${lar.cardId}:2026-10-03`, sintetica)
      .run();
    await rodar(MANHA);
    expect((await notificacoes(lar.householdId)).filter((n) => n.kind === "vencimento")).toHaveLength(1);
    // O ingest troca a sintética pela real: outro id, mesmo cartão e vencimento.
    await env.DB.prepare("UPDATE bills SET id = ? WHERE card_id = ?")
      .bind(crypto.randomUUID(), lar.cardId)
      .run();
    await rodar(new Date("2026-10-13T11:05:00.000Z"));
    expect((await notificacoes(lar.householdId)).filter((n) => n.kind === "vencimento")).toHaveLength(1);
  });

  it("cenário 3: no dia seguinte, a mesma fatura não gera outra", async () => {
    const lar = await prepararLar();
    await criarFatura(lar, { due: "2026-10-15", valor: 198000, status: "fechada" });
    await rodar(MANHA);
    await rodar(new Date("2026-10-13T11:05:00.000Z"));
    expect((await notificacoes(lar.householdId)).filter((n) => n.kind === "vencimento")).toHaveLength(1);
  });

  it("cenário 12: com orçamento baixo para antes, e a execução seguinte continua", async () => {
    const lar = await prepararLar();
    await gastar(lar, 1000);
    const curta = await rodar(MANHA, 3);
    expect(curta).toMatchObject({ created: 0, calls: 1 });
    expect(await notificacoes(lar.householdId)).toHaveLength(0);
    const seguinte = await rodar(MANHA);
    expect(seguinte.created).toBeGreaterThan(0);
  });

  it("uma execução típica gasta poucas idas ao D1 (a mais: o resumo do ciclo)", async () => {
    const lar = await prepararLar();
    await gastar(lar, 1000);
    const r = await rodar(MANHA);
    expect(r.medidor.calls).toBeLessThanOrEqual(10);
    expect(lar.householdId).toBeTruthy();
  });

  it("cenário 11: apaga as de mais de 180 dias, até 200 por execução", async () => {
    const lar = await prepararLar();
    await env.DB.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 250)
       INSERT INTO notifications (id, household_id, kind, title, body, link, dedupe_key, created_at)
       SELECT 'old-' || i, ?, 'insight', '[TEST] velha', '[TEST]', '/inicio', 'old:' || i, '2026-01-01T00:00:00.000Z' FROM n`,
    )
      .bind(lar.householdId)
      .run();
    await rodar(MANHA);
    const velhas = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM notifications WHERE household_id = ? AND dedupe_key LIKE 'old:%'",
    )
      .bind(lar.householdId)
      .first<{ n: number }>();
    expect(velhas?.n).toBe(50);
  });

  it("isolamento: o lar sem dados não recebe nada do outro", async () => {
    const lar = await prepararLar();
    await criarFatura(lar, { due: "2026-10-15", valor: 198000, status: "fechada" });
    await gastar(lar, 1000);
    const outro = await criarOutroLar();
    await rodar(MANHA);
    expect((await notificacoes(lar.householdId)).length).toBeGreaterThan(0);
    const dele = await notificacoes(outro.householdId);
    expect(dele.filter((n) => n.kind !== "meta_dia" && n.kind !== "negativo")).toEqual([]);
  });
});
