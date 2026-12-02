import { afterEach, describe, expect, it, vi } from "vitest";
import type { ParsedBackup } from "../../../src/shared/backup/format";
import { BACKUP_PAGE_SIZE } from "../../../src/shared/backup/tables";
import { brand } from "../../../src/shared/brand";
import { montarBackup, nomeDoBackup } from "../../../src/web/backup/export";
import {
  ContagemDiferenteError,
  lerBackup,
  mensagemDaLeitura,
  mensagemDaRestauracao,
  restaurar,
} from "../../../src/web/backup/restore";
import { ApiError } from "../../../src/web/lib/api";

const IT = 1000;
const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { "content-type": "application/json" } });

afterEach(() => vi.unstubAllGlobals());

describe("exportar e restaurar no navegador", () => {
  it("ida e volta: meta, páginas, cifra, leitura e páginas de 50 até o finish", async () => {
    const linhas = Array.from({ length: 120 }, (_, i) => [`t${i}`, `[TEST] ${i}`]);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url === "/api/backup/meta") {
          return json({
            schemaVersion: 19,
            appVersion: "0.1.0",
            householdId: "h",
            memberIds: ["m"],
            tables: [{ name: "feature_flags", columns: ["name", "enabled"], rowCount: 120 }],
          });
        }
        const depois = Number(new URL(url, "http://x").searchParams.get("after"));
        const fatia = linhas.slice(depois, depois + 50);
        return json({ rows: fatia, next: depois + 50 < 120 ? depois + 50 : null });
      }),
    );
    const feito = await montarBackup({
      senha: "senha-de-teste",
      iterations: IT,
      agora: new Date("2026-12-02T01:00:00Z"),
    });
    expect(feito.nome).toBe("matrimoney-backup-2026-12-01.sql.enc");
    expect(feito.linhas).toBe(120);

    const backup = await lerBackup(feito.bytes, "senha-de-teste", IT);
    expect(backup.tables[0]?.rows).toEqual(linhas);

    const paginas: number[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        const corpo = JSON.parse(String(init.body));
        if (url === "/api/restore/rows") paginas.push(corpo.rows.length);
        if (url === "/api/restore/finish") return json({ counts: { feature_flags: 120 } });
        return json({ ok: true });
      }),
    );
    const contagens = await restaurar({ ...backup, tables: backup.tables });
    expect(paginas).toEqual([BACKUP_PAGE_SIZE, BACKUP_PAGE_SIZE, 20]);
    expect(contagens.feature_flags).toBe(120);
  });

  it("contagem diferente no fim: erro", async () => {
    const backup: ParsedBackup = {
      appVersion: "0",
      schemaVersion: 1,
      createdAt: "2026-12-01T00:00:00Z",
      householdId: "h",
      memberIds: ["m"],
      totalRows: 1,
      tables: [{ name: "fx_rates", columns: ["currency"], rows: [["USD"]] }],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.endsWith("/finish") ? json({ counts: { fx_rates: 0 } }) : json({ ok: true }),
      ),
    );
    await expect(restaurar(backup)).rejects.toBeInstanceOf(ContagemDiferenteError);
  });

  it("mensagens: senha errada, outro arquivo, recusas e parada no meio mantendo os dados", async () => {
    const lixo = new TextEncoder().encode("não sou backup ".repeat(10));
    await expect(lerBackup(lixo, "x", IT)).rejects.toThrow();
    expect(mensagemDaLeitura(await lerBackup(lixo, "x", IT).catch((e) => e))).toBe(
      `Este arquivo não é um backup do ${brand.name}.`,
    );
    expect(mensagemDaRestauracao(new ApiError(409, "backup_mais_novo", "x")).texto).toContain(
      "versão mais nova",
    );
    expect(mensagemDaRestauracao(new ApiError(409, "backup_sem_voce", "x")).recusa).toBe(true);
    const parou = mensagemDaRestauracao(new ApiError(500, "erro_interno", "Algo deu errado."));
    expect(parou.recusa).toBe(false);
    expect(parou.texto).toContain("A restauração parou no meio");
    expect(parou.texto).toContain("dados atuais foram mantidos");
  });

  // meta devolve as contagens da lista, na ordem das chamadas (a última se repete).
  function fetchComMeta(contagens: number[]) {
    let chamadas = 0;
    const fn = vi.fn(async (url: string) => {
      if (url === "/api/backup/meta") {
        const rowCount = contagens[Math.min(chamadas, contagens.length - 1)];
        chamadas += 1;
        return json({
          schemaVersion: 19,
          appVersion: "0.1.0",
          householdId: "h",
          memberIds: ["m"],
          tables: [{ name: "feature_flags", columns: ["name", "enabled"], rowCount }],
        });
      }
      return json({
        rows: [
          ["a", 1],
          ["b", 1],
        ],
        next: null,
      });
    });
    vi.stubGlobal("fetch", fn);
    return fn;
  }

  it("dados mudaram durante a leitura: refaz uma vez e termina", async () => {
    const fn = fetchComMeta([2, 3, 2, 2]);
    const feito = await montarBackup({ senha: "senha-de-teste", iterations: IT });
    expect(feito.linhas).toBe(2);
    expect(fn.mock.calls.filter(([u]) => u === "/api/backup/meta")).toHaveLength(4);
  });

  it("mudaram de novo: avisa para tentar de novo em alguns minutos", async () => {
    fetchComMeta([2, 3, 2, 4]);
    await expect(montarBackup({ senha: "senha-de-teste", iterations: IT })).rejects.toThrow(
      "Tente de novo em alguns minutos",
    );
  });

  it("nome do arquivo usa a data de São Paulo", () => {
    expect(nomeDoBackup(new Date("2026-12-01T02:00:00Z"))).toBe("matrimoney-backup-2026-11-30.sql.enc");
  });
});
