import { describe, expect, it } from "vitest";
import { currentSlot } from "../../../src/worker/notifications/slots";

// São Paulo é UTC-3 o ano todo (sem horário de verão desde 2019).
const sp = (hhmm: string) => new Date(`2026-11-10T${hhmm}:00-03:00`);

describe("currentSlot: os três horários de São Paulo", () => {
  it.each([
    ["06:00", null],
    ["07:59", null],
    ["08:00", "manha"],
    ["11:59", "manha"],
    ["12:00", "meio_dia"],
    ["14:59", "meio_dia"],
    ["15:00", null],
    ["21:29", null],
    ["21:30", "noite"],
    ["22:59", "noite"],
    ["23:00", null],
    ["00:00", null],
  ])("%s -> %s", (hora, esperado) => {
    expect(currentSlot(sp(hora))).toBe(esperado);
  });
});
