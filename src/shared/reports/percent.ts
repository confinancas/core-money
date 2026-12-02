// Percentuais do relatório mensal (TASK-1001). Puro, sem DOM nem banco.

const umaCasa = (n: number): number => Math.round(n * 10) / 10;

// Realizado em % da renda, com 1 casa. Renda zero (ou negativa) não tem percentual.
export function realizedPct(amountCents: number, incomeCents: number): number | null {
  if (!(incomeCents > 0)) return null;
  return umaCasa((amountCents / incomeCents) * 100);
}

// Diferença em pontos entre o realizado (já arredondado) e o plano, com 1 casa.
export function deltaPts(realized: number, plan: number): number {
  return umaCasa(realized - plan);
}

// Menos de 0,05 ponto de diferença é "no plano".
export const isOnPlan = (delta: number): boolean => Math.abs(delta) < 0.05;

const texto = (n: number): string => (Number.isInteger(n) ? String(n) : n.toFixed(1).replace(".", ","));

// "39%", "2,5%".
export const formatPct = (n: number): string => `${texto(n)}%`;

// "4 pts", "2,5 pts" (o sinal vai na seta, não no número).
export const formatPts = (n: number): string => `${texto(Math.abs(n))} pts`;
