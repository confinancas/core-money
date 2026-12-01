// Contas do ciclo em centavos inteiros (TASK-0803). Nada de ponto flutuante no dinheiro.

// n ÷ d arredondado para o inteiro mais próximo, meia unidade para longe do zero. Só inteiros; divisor zero lança.
export function divRound(n: number, d: number): number {
  if (!Number.isInteger(n) || !Number.isInteger(d)) throw new RangeError("divRound só aceita inteiros");
  if (d === 0) throw new RangeError("divisor zero");
  const a = Math.abs(n);
  const b = Math.abs(d);
  const resto = a % b;
  const quociente = (a - resto) / b + (2 * resto >= b ? 1 : 0);
  return quociente === 0 ? 0 : n < 0 !== d < 0 ? -quociente : quociente;
}

// Limite de gasto: a renda do ciclo anterior × a soma dos cinco percentuais do limite. Sem renda, sem limite.
export function spendLimitCents(prevIncomeCents: number, limitPct: number): number | null {
  return prevIncomeCents > 0 ? divRound(prevIncomeCents * limitPct, 100) : null;
}

// Meta por dia: (limite − contas que se repetem) ÷ dias do ciclo. Pode ser negativa. Sem limite, sem meta.
export function dailyTargetCents(
  limitCents: number | null,
  recurringCents: number,
  totalDays: number,
): number | null {
  return limitCents === null ? null : divRound(limitCents - recurringCents, totalDays);
}
