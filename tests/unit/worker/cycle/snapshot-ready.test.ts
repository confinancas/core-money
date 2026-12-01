import { describe, expect, it } from "vitest";
import { isSnapshotReady } from "../../../../src/worker/cycle/snapshot-ready";

// Ciclo que começa em 11/11/2026; o início do dia em São Paulo é 03:00 UTC.
const base = { startsOn: "2026-11-11", bancosAtivos: ["b1", "b2"] };
const rodou = (bankItemId: string, startedAt: string, finishedAt: string | null = startedAt) => ({
  bankItemId,
  startedAt,
  finishedAt,
});

describe("isSnapshotReady", () => {
  it("(a) todos os bancos ativos com execução terminada a partir do início do dia", () => {
    const execucoes = [rodou("b1", "2026-11-11T08:00:00Z"), rodou("b2", "2026-11-11T08:05:00Z")];
    expect(isSnapshotReady({ ...base, execucoes, dayIndex: 1, now: "2026-11-11T09:00:00Z" })).toBe(true);
  });
  it("(a) falta um banco, ou a execução é anterior ao início, ou não terminou: não está pronta", () => {
    const hora = "2026-11-11T09:00:00Z"; // 06:00 em São Paulo
    expect(
      isSnapshotReady({ ...base, execucoes: [rodou("b1", "2026-11-11T08:00:00Z")], dayIndex: 1, now: hora }),
    ).toBe(false);
    expect(
      isSnapshotReady({
        ...base,
        execucoes: [rodou("b1", "2026-11-11T02:59:00Z"), rodou("b2", "2026-11-11T08:00:00Z")],
        dayIndex: 1,
        now: hora,
      }),
    ).toBe(false);
    expect(
      isSnapshotReady({
        ...base,
        execucoes: [rodou("b1", "2026-11-11T08:00:00Z", null), rodou("b2", "2026-11-11T08:00:00Z")],
        dayIndex: 1,
        now: hora,
      }),
    ).toBe(false);
  });
  it("sem banco conectado conta como (a)", () => {
    expect(
      isSnapshotReady({ ...base, bancosAtivos: [], execucoes: [], dayIndex: 1, now: "2026-11-11T06:00:00Z" }),
    ).toBe(true);
  });
  it("(b) passou do meio-dia de São Paulo do 1º dia", () => {
    const entrada = { ...base, execucoes: [], dayIndex: 1 };
    expect(isSnapshotReady({ ...entrada, now: "2026-11-11T14:59:00Z" })).toBe(false); // 11:59
    expect(isSnapshotReady({ ...entrada, now: "2026-11-11T15:00:00Z" })).toBe(true); // 12:00
  });
  it("(c) a partir do 2º dia, sempre", () => {
    expect(isSnapshotReady({ ...base, execucoes: [], dayIndex: 2, now: "2026-11-12T03:00:00Z" })).toBe(true);
  });
});
