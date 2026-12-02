// Horários dos geradores (TASK-0702), no fuso de São Paulo. A faixa deixa o cron atrasado recuperar o horário; passada
// a faixa, o horário se perde, para nenhum aviso sair tarde demais.
import type { Slot } from "../../shared/notifications/slot";

const formato = new Intl.DateTimeFormat("en-GB", {
  timeZone: "America/Sao_Paulo",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const FAIXAS: { slot: Slot; de: number; ate: number }[] = [
  { slot: "manha", de: 8 * 60, ate: 12 * 60 },
  { slot: "meio_dia", de: 12 * 60, ate: 15 * 60 },
  { slot: "noite", de: 21 * 60 + 30, ate: 23 * 60 },
];

export function currentSlot(now: Date): Slot | null {
  const [hora, minuto] = formato.format(now).split(":").map(Number);
  const minutos = (hora ?? 0) * 60 + (minuto ?? 0);
  return FAIXAS.find((f) => minutos >= f.de && minutos < f.ate)?.slot ?? null;
}
