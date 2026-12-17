import { describe, expect, it } from "vitest";
import {
  caminhoDaFila,
  filtroDaBusca,
  nextInQueue,
  withQueueParam,
} from "../../../../src/web/hooks/useQueueNavigation";

// Modo fila (TASK-0404): a ordem da fila é local_date desc e id desc. Itens de teste [TEST].
const item = (id: string, localDate: string) => ({
  transactionId: id,
  localDate,
  detailPath: `/pix/${id}`,
});

describe("nextInQueue", () => {
  const fila = [item("c", "2026-11-10"), item("b", "2026-11-09"), item("a", "2026-11-08")];

  it("no meio: devolve o item seguinte da lista", () => {
    expect(nextInQueue(fila, { id: "c", localDate: "2026-11-10" })?.transactionId).toBe("b");
  });

  it("no fim: sem depois, devolve o primeiro diferente do atual", () => {
    expect(nextInQueue(fila, { id: "a", localDate: "2026-11-08" })?.transactionId).toBe("c");
  });

  it("atual removido da fila: devolve o primeiro da lista", () => {
    // Removido e mais novo que toda a fila: o primeiro da lista vem depois dele.
    expect(nextInQueue(fila, { id: "zz", localDate: "2026-11-12" })?.transactionId).toBe("c");
  });

  it("atual removido no meio da fila: devolve o primeiro depois dele, e não o topo", () => {
    // O item 'a9' (09/11) já saiu da fila: o próximo é o primeiro depois dele, 'a'; nunca o 'c' do topo.
    expect(nextInQueue(fila, { id: "a9", localDate: "2026-11-09" })?.transactionId).toBe("a");
    expect(nextInQueue(fila, { id: "bz", localDate: "2026-11-09" })?.transactionId).toBe("b");
  });

  it("mesma data com ids diferentes: o id menor vem depois", () => {
    const mesmaData = [item("d", "2026-11-10"), item("b", "2026-11-10"), item("a", "2026-11-10")];
    expect(nextInQueue(mesmaData, { id: "d", localDate: "2026-11-10" })?.transactionId).toBe("b");
    expect(nextInQueue(mesmaData, { id: "b", localDate: "2026-11-10" })?.transactionId).toBe("a");
  });

  it("lista vazia ou só o atual: null", () => {
    expect(nextInQueue([], { id: "a", localDate: "2026-11-08" })).toBeNull();
    expect(nextInQueue([item("a", "2026-11-08")], { id: "a", localDate: "2026-11-08" })).toBeNull();
  });
});

describe("withQueueParam", () => {
  it("acrescenta ?fila=1 em pix, compras e pix recebido", () => {
    expect(withQueueParam("/pix/t1")).toBe("/pix/t1?fila=1");
    expect(withQueueParam("/compras/t2")).toBe("/compras/t2?fila=1");
    expect(withQueueParam("/pix-recebido/t3")).toBe("/pix-recebido/t3?fila=1");
  });

  it("junta com query existente e não mexe em outro caminho", () => {
    expect(withQueueParam("/pix/t1?x=1")).toBe("/pix/t1?x=1&fila=1");
    expect(withQueueParam("/cartoes/c1")).toBe("/cartoes/c1");
  });

  it("leva a aba de onde veio, e a fila reabre nela", () => {
    expect(withQueueParam("/pix/t1", "pix")).toBe("/pix/t1?fila=1&filtro=pix");
    expect(withQueueParam("/pix/t1", "todos")).toBe("/pix/t1?fila=1");
    expect(caminhoDaFila("entradas")).toBe("/para-categorizar?filtro=entradas");
    expect(caminhoDaFila("todos")).toBe("/para-categorizar");
    expect(filtroDaBusca(new URLSearchParams("filtro=cartao"))).toBe("cartao");
    expect(filtroDaBusca(new URLSearchParams("filtro=xyz"))).toBe("todos");
  });
});
