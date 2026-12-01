import { env } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { pluggyFalsoEmMemoria } from "../../../src/worker/dev/pluggy-fake-fetch";
import { IDS_POR_MENSAGEM_DE_CLASSIFICACAO } from "../../../src/worker/sync/plan";
import { startRun } from "../../../src/worker/sync/runs";
import { runSyncSlice } from "../../../src/worker/sync/slice";
import {
  AGORA,
  AMBIENTE,
  contaDeTransacoes,
  cursorDaExecucao,
  db,
  execucao,
  rodar,
  semearBanco,
} from "./importacao-helpers";

// A fatia de transações em mensagens da fila (TASK-0208): a fase transacoes grava as linhas e deixa os ids no cursor; a
// fase classificacao classifica os ids em trechos (IDS_POR_MENSAGEM_DE_CLASSIFICACAO por mensagem); a fase pos_gravacao
// roda as demais etapas do afterIngest e só então anda. O afterIngest e a classificação são espiados (o módulo continua
// real) para provar em qual mensagem cada um roda.
const espiao = vi.hoisted(() => ({
  chamadas: [] as { novas: number; existentes: number; classificar: boolean | undefined }[],
  classificacoes: [] as string[][],
  atualizadas: [] as string[][],
}));
vi.mock("../../../src/worker/bank/after-ingest", async (importOriginal) => {
  const real = await importOriginal<typeof import("../../../src/worker/bank/after-ingest")>();
  return {
    ...real,
    afterIngest: async (...argumentos: Parameters<typeof real.afterIngest>) => {
      espiao.atualizadas.push([...argumentos[1].updatedIds]);
      espiao.chamadas.push({
        novas: argumentos[1].insertedIds.length,
        existentes: argumentos[1].updatedIds.length,
        classificar: argumentos[1].classificar,
      });
      return real.afterIngest(...argumentos);
    },
    etapaClassificacao: async (...argumentos: Parameters<typeof real.etapaClassificacao>) => {
      espiao.classificacoes.push([...argumentos[2]]);
      return real.etapaClassificacao(...argumentos);
    },
  };
});

const BASE = pluggyFalsoEmMemoria(3);

const passo = (runId: string, seq: number) =>
  runSyncSlice(AMBIENTE, { db: db(), fetch: BASE }, { runId, seq, tentativa: 1 }, AGORA);

const filaDeCategorizacao = async (): Promise<number> =>
  (await env.DB.prepare("SELECT COUNT(*) AS n FROM categorization_queue").first<{ n: number }>())?.n ?? 0;

async function cursorBruto(runId: string) {
  const linha = await env.DB.prepare("SELECT cursor_json FROM sync_runs WHERE id = ?")
    .bind(runId)
    .first<{ cursor_json: string }>();
  return JSON.parse(linha?.cursor_json ?? "{}") as {
    seq: number;
    phase: string;
    pos: {
      novas: string[];
      existentes: string[];
      classificadas: number;
      offsetDepois: number | null;
      paginaDepois: string | null;
    } | null;
  };
}

// Leva a execução até a primeira fatia de transações com linhas (inicio e faturas rodam antes, seq 0 e 1).
async function atePrimeiraGravacao() {
  const banco = await semearBanco();
  const runId = (await startRun(db(), banco.itemId, "historico", AGORA)) as string;
  await passo(runId, 0);
  await passo(runId, 1);
  espiao.chamadas.length = 0;
  espiao.classificacoes.length = 0;
  return { banco, runId };
}

describe("fatia de transações em mensagens (TASK-0208)", () => {
  it("a gravação deixa os ids no cursor; a classificação os classifica; a pós-gravação roda as demais etapas e anda", async () => {
    const { banco, runId } = await atePrimeiraGravacao();
    const filaAntes = await filaDeCategorizacao();

    expect(await passo(runId, 2)).toEqual({ tipo: "continua" });
    const aposGravacao = await cursorBruto(runId);
    expect(aposGravacao).toMatchObject({ seq: 3, phase: "classificacao" });
    expect(aposGravacao.pos?.classificadas).toBe(0);
    expect(aposGravacao.pos?.novas).toHaveLength(3);
    const ids = (
      await env.DB.prepare("SELECT id FROM transactions WHERE bank_item_id = ?")
        .bind(banco.itemId)
        .all<{ id: string }>()
    ).results.map((linha) => linha.id);
    expect([...(aposGravacao.pos?.novas ?? [])].sort()).toEqual([...ids].sort());
    // As linhas estão gravadas, mas nenhuma etapa depois da gravação rodou ainda.
    expect(espiao.chamadas).toEqual([]);
    expect(espiao.classificacoes).toEqual([]);
    expect(await filaDeCategorizacao()).toBe(filaAntes);

    // 3 ids cabem num trecho só: a classificação roda para os 3 e a fase passa a pos_gravacao, ainda sem as demais etapas.
    expect(await passo(runId, 3)).toEqual({ tipo: "continua" });
    expect(espiao.classificacoes).toEqual([aposGravacao.pos?.novas]);
    expect(espiao.chamadas).toEqual([]);
    expect(await filaDeCategorizacao()).toBe(filaAntes);
    expect(await cursorBruto(runId)).toMatchObject({ seq: 4, phase: "pos_gravacao" });

    expect(await passo(runId, 4)).toEqual({ tipo: "continua" });
    expect(espiao.chamadas).toEqual([{ novas: 3, existentes: 0, classificar: false }]);
    expect(espiao.classificacoes).toHaveLength(1);
    expect(await filaDeCategorizacao()).toBeGreaterThan(filaAntes);
    const aposPos = await cursorBruto(runId);
    expect(aposPos).toMatchObject({ seq: 5, phase: "transacoes", pos: null });
  });

  it("a ordem das fases: transacoes, classificacao (uma ou mais) e pos_gravacao, e a progressão não conta as mensagens depois da gravação", async () => {
    const banco = await semearBanco();
    const runId = (await startRun(db(), banco.itemId, "historico", AGORA)) as string;
    const fases: string[] = [];
    let seq = 0;
    let feitasNaGravacao = -1;
    for (let i = 0; i < 400; i++) {
      const antes = await cursorDaExecucao(runId);
      fases.push(antes.phase);
      const resultado = await passo(runId, seq);
      if (resultado.tipo !== "continua") break;
      const depois = await cursorDaExecucao(runId);
      if (antes.phase === "transacoes" && depois.phase === "classificacao")
        feitasNaGravacao = depois.slices_done;
      if (antes.phase === "pos_gravacao" && feitasNaGravacao >= 0) {
        // A gravação não somou fatia feita; a pos soma só quando a janela acaba.
        expect(depois.slices_done).toBeGreaterThanOrEqual(feitasNaGravacao);
        feitasNaGravacao = -1;
      }
      seq += 1;
    }
    for (let i = 0; i < fases.length; i++) {
      if (fases[i] === "classificacao") expect(["transacoes", "classificacao"]).toContain(fases[i - 1]);
      if (fases[i] === "pos_gravacao") expect(fases[i - 1]).toBe("classificacao");
      if (fases[i - 1] === "transacoes" && fases[i] !== "transacoes") {
        expect(["classificacao", "conciliar"]).toContain(fases[i]);
      }
      if (fases[i - 1] === "classificacao" && fases[i] !== "classificacao")
        expect(fases[i]).toBe("pos_gravacao");
    }
    expect(fases).toContain("classificacao");
    expect(fases).toContain("pos_gravacao");
    expect(fases.indexOf("pos_gravacao")).toBeGreaterThan(fases.indexOf("transacoes"));
    expect(fases.indexOf("conciliar")).toBeGreaterThan(fases.lastIndexOf("pos_gravacao"));
    expect((await execucao(runId))?.status).toBe("ok");
    expect(await contaDeTransacoes(banco.itemId)).toBeGreaterThan(0);
  });

  it("repetir a mensagem de gravação (mesmo seq) pula: nada duplica e o cursor não muda", async () => {
    const { banco, runId } = await atePrimeiraGravacao();
    await passo(runId, 2);
    const total = await contaDeTransacoes(banco.itemId);
    const cursor = await cursorBruto(runId);

    expect(await passo(runId, 2)).toEqual({ tipo: "pulou" });
    expect(await contaDeTransacoes(banco.itemId)).toBe(total);
    expect(await cursorBruto(runId)).toEqual(cursor);
    expect(espiao.chamadas).toEqual([]);
  });

  it("repetir a mensagem pós-gravação (mesmo seq) pula: as etapas não rodam de novo e a fila não duplica", async () => {
    const { banco, runId } = await atePrimeiraGravacao();
    await passo(runId, 2);
    await passo(runId, 3);
    await passo(runId, 4);
    const fila = await filaDeCategorizacao();
    const total = await contaDeTransacoes(banco.itemId);
    const cursor = await cursorBruto(runId);
    const chamadas = espiao.chamadas.length;

    expect(await passo(runId, 4)).toEqual({ tipo: "pulou" });
    expect(espiao.chamadas.length).toBe(chamadas);
    expect(await filaDeCategorizacao()).toBe(fila);
    expect(await contaDeTransacoes(banco.itemId)).toBe(total);
    expect(await cursorBruto(runId)).toEqual(cursor);
  });

  it("uma importação inteira dá o mesmo estado ao repetir cada mensagem uma vez", async () => {
    const limpa = await semearBanco();
    const runLimpa = (await startRun(db(), limpa.itemId, "historico", AGORA)) as string;
    await rodar(runLimpa, BASE);

    const repetida = await semearBanco();
    const runRepetida = (await startRun(db(), repetida.itemId, "historico", AGORA)) as string;
    let seq = 0;
    for (let i = 0; i < 400; i++) {
      const resultado = await passo(runRepetida, seq);
      if (resultado.tipo !== "continua") break;
      // A mesma mensagem de novo: a guarda de seq a pula.
      expect(await passo(runRepetida, seq)).toEqual({ tipo: "pulou" });
      seq += 1;
    }
    expect(await contaDeTransacoes(repetida.itemId)).toBe(await contaDeTransacoes(limpa.itemId));
    expect(await execucao(runRepetida)).toMatchObject({ status: "ok", progress_pct: 100 });
    const contagem = async (itemId: string, movimento: string) =>
      (
        await env.DB.prepare("SELECT COUNT(*) AS n FROM transactions WHERE bank_item_id = ? AND movement = ?")
          .bind(itemId, movimento)
          .first<{ n: number }>()
      )?.n;
    expect(await contagem(repetida.itemId, "pagamento_fatura")).toBe(
      await contagem(limpa.itemId, "pagamento_fatura"),
    );
  }, 30_000);

  it("a mensagem pós-gravação refeita depois de uma queda (mesmo seq, cursor sem andar) completa sem duplicar", async () => {
    const { banco, runId } = await atePrimeiraGravacao();
    await passo(runId, 2);
    await passo(runId, 3);
    const cursorAntes = await cursorBruto(runId);
    // A primeira tentativa da pos roda as etapas, mas o cursor não grava (queda): o seq e a fase voltam ao que eram.
    await passo(runId, 4);
    await env.DB.prepare("UPDATE sync_runs SET cursor_json = ? WHERE id = ?")
      .bind(JSON.stringify(cursorAntes), runId)
      .run();
    const fila = await filaDeCategorizacao();
    const total = await contaDeTransacoes(banco.itemId);

    expect(await passo(runId, 4)).toEqual({ tipo: "continua" });
    expect(await contaDeTransacoes(banco.itemId)).toBe(total);
    expect(await filaDeCategorizacao()).toBe(fila);
    expect(await cursorBruto(runId)).toMatchObject({ seq: 5, phase: "transacoes", pos: null });
  });
});

// Fatia com mais ids que um trecho de classificação: 50 linhas = trechos de 20, 20 e 10.
describe("classificação em trechos da fila (TASK-0208, fase 3)", () => {
  const LINHAS = 50;
  const MUITAS = pluggyFalsoEmMemoria(LINHAS);
  const passoMuitas = (runId: string, seq: number) =>
    runSyncSlice(AMBIENTE, { db: db(), fetch: MUITAS }, { runId, seq, tentativa: 1 }, AGORA);

  async function ateAGravacao() {
    const banco = await semearBanco();
    const runId = (await startRun(db(), banco.itemId, "historico", AGORA)) as string;
    await passoMuitas(runId, 0);
    await passoMuitas(runId, 1);
    espiao.chamadas.length = 0;
    espiao.classificacoes.length = 0;
    await passoMuitas(runId, 2);
    return { banco, runId };
  }

  it("cada mensagem classifica no máximo IDS_POR_MENSAGEM_DE_CLASSIFICACAO ids, sem repetir nem pular nenhum, e a fase só passa no último trecho", async () => {
    const { runId } = await ateAGravacao();
    const inicial = await cursorBruto(runId);
    const todos = [...(inicial.pos?.novas ?? []), ...(inicial.pos?.existentes ?? [])];
    expect(todos).toHaveLength(LINHAS);

    const fases: Array<[string, number | undefined]> = [];
    let seq = 3;
    for (let i = 0; i < 10; i++) {
      const cursor = await cursorBruto(runId);
      if (cursor.phase !== "classificacao") break;
      fases.push([cursor.phase, cursor.pos?.classificadas]);
      expect(await passoMuitas(runId, seq)).toEqual({ tipo: "continua" });
      seq += 1;
    }
    expect(fases).toEqual([
      ["classificacao", 0],
      ["classificacao", IDS_POR_MENSAGEM_DE_CLASSIFICACAO],
      ["classificacao", 2 * IDS_POR_MENSAGEM_DE_CLASSIFICACAO],
    ]);
    expect(espiao.classificacoes.map((trecho) => trecho.length)).toEqual([20, 20, 10]);
    for (const trecho of espiao.classificacoes) {
      expect(trecho.length).toBeLessThanOrEqual(IDS_POR_MENSAGEM_DE_CLASSIFICACAO);
    }
    expect(espiao.classificacoes.flat()).toEqual(todos);
    // Nenhuma das demais etapas rodou nas mensagens de classificação; a fase agora é a pós-gravação, com tudo contado.
    expect(espiao.chamadas).toEqual([]);
    expect(await cursorBruto(runId)).toMatchObject({
      seq,
      phase: "pos_gravacao",
      pos: { classificadas: LINHAS },
    });
  });

  it("repetir uma mensagem de classificação (mesmo seq) pula; o trecho refeito depois de uma queda dá o mesmo estado", async () => {
    const { banco, runId } = await ateAGravacao();
    await passoMuitas(runId, 3);
    const cursor = await cursorBruto(runId);
    expect(cursor).toMatchObject({ seq: 4, phase: "classificacao", pos: { classificadas: 20 } });
    const trechos = espiao.classificacoes.length;

    expect(await passoMuitas(runId, 3)).toEqual({ tipo: "pulou" });
    expect(espiao.classificacoes).toHaveLength(trechos);
    expect(await cursorBruto(runId)).toEqual(cursor);

    // Queda depois do trabalho e antes de gravar o cursor: o trecho 2 roda duas vezes, e o estado é o mesmo.
    await passoMuitas(runId, 4);
    const depoisDoTrecho2 = await cursorBruto(runId);
    const estado = async () =>
      (
        await env.DB.prepare(
          "SELECT id, movement, movement_original, income_kind, categorized_by FROM transactions WHERE bank_item_id = ? ORDER BY id",
        )
          .bind(banco.itemId)
          .all()
      ).results;
    const estadoDepois = await estado();
    await env.DB.prepare("UPDATE sync_runs SET cursor_json = ? WHERE id = ?")
      .bind(JSON.stringify(cursor), runId)
      .run();
    expect(await passoMuitas(runId, 4)).toEqual({ tipo: "continua" });
    expect(await estado()).toEqual(estadoDepois);
    expect(await cursorBruto(runId)).toEqual(depoisDoTrecho2);
    expect(espiao.classificacoes[1]).toEqual(espiao.classificacoes[trechos]);
  });

  it("uma importação inteira em trechos termina ok, com os mesmos movimentos que a de um trecho só", async () => {
    const pequena = await semearBanco();
    const runPequena = (await startRun(db(), pequena.itemId, "historico", AGORA)) as string;
    await rodar(runPequena, BASE);
    expect((await execucao(runPequena))?.status).toBe("ok");

    espiao.classificacoes.length = 0;
    const grande = await semearBanco();
    const runGrande = (await startRun(db(), grande.itemId, "historico", AGORA)) as string;
    await rodar(runGrande, MUITAS);
    expect(await execucao(runGrande)).toMatchObject({ status: "ok", progress_pct: 100 });
    expect(espiao.classificacoes.some((trecho) => trecho.length === IDS_POR_MENSAGEM_DE_CLASSIFICACAO)).toBe(
      true,
    );
    const movimentos = async (itemId: string) =>
      [
        ...new Set(
          (
            await env.DB.prepare("SELECT movement FROM transactions WHERE bank_item_id = ?")
              .bind(itemId)
              .all<{ movement: string }>()
          ).results.map((linha) => linha.movement),
        ),
      ].sort();
    expect(await movimentos(grande.itemId)).toEqual(await movimentos(pequena.itemId));
  }, 30_000);

  it("um cursor gravado antes da fase classificacao (pos_gravacao sem classificadas) volta a classificar primeiro", async () => {
    const { runId } = await ateAGravacao();
    const cursor = await cursorBruto(runId);
    const antigo = { ...cursor, phase: "pos_gravacao", pos: { ...cursor.pos, classificadas: undefined } };
    await env.DB.prepare("UPDATE sync_runs SET cursor_json = ? WHERE id = ?")
      .bind(JSON.stringify(antigo), runId)
      .run();
    espiao.classificacoes.length = 0;
    await passoMuitas(runId, 3);
    expect(espiao.classificacoes).toHaveLength(1);
    expect(await cursorBruto(runId)).toMatchObject({ phase: "classificacao", pos: { classificadas: 20 } });
  });
});

// Releitura diária: as linhas que já existem (pos.existentes) também são classificadas e vão como updatedIds na pós-gravação.
describe("releitura diária: as linhas existentes na cadeia (TASK-0208, correção)", () => {
  const MUITAS = pluggyFalsoEmMemoria(30);
  const passoMuitas = (runId: string, seq: number) =>
    runSyncSlice(AMBIENTE, { db: db(), fetch: MUITAS }, { runId, seq, tentativa: 1 }, AGORA);

  it("a segunda execução diaria do dia classifica e passa à pós-gravação exatamente os ids de pos.existentes, na ordem", async () => {
    const banco = await semearBanco();
    const primeira = (await startRun(db(), banco.itemId, "diaria", AGORA)) as string;
    await rodar(primeira, MUITAS);
    expect((await execucao(primeira))?.status).toBe("ok");

    const runId = (await startRun(db(), banco.itemId, "diaria", AGORA)) as string;
    espiao.chamadas.length = 0;
    espiao.classificacoes.length = 0;
    espiao.atualizadas.length = 0;
    const existentes: string[] = [];
    let achouMaisQueUmTrecho = false;
    let seq = 0;
    for (let i = 0; i < 400; i++) {
      const cursor = await cursorBruto(runId);
      if (cursor.phase === "classificacao" && cursor.pos?.classificadas === 0) {
        // A releitura não traz linha nova; as existentes passam de um trecho.
        expect(cursor.pos.novas).toEqual([]);
        expect(cursor.pos.existentes.length).toBeGreaterThan(IDS_POR_MENSAGEM_DE_CLASSIFICACAO);
        achouMaisQueUmTrecho = true;
        existentes.push(...cursor.pos.existentes);
      }
      const resultado = await passoMuitas(runId, seq);
      if (resultado.tipo !== "continua") break;
      seq += 1;
    }
    expect(achouMaisQueUmTrecho).toBe(true);
    expect(espiao.classificacoes.flat()).toEqual(existentes);
    expect(espiao.atualizadas.flat()).toEqual(existentes);
  });
});
