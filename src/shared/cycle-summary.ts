import {
  type Ciclo,
  cycleLabel,
  dayIndex,
  daysLeftIncludingToday,
  sameDayInPrevious,
  totalDays,
} from "./cycle";
import { divRound } from "./cycle-math";

// Os números do dia (TASK-0804): o anel, o ritmo, o "Pode gastar hoje" e o "Falta depositar". Tudo em centavos inteiros;
// as somas vêm do SQL e esta função só faz a aritmética, sem laço sobre transações.

export type CycleSummary = {
  today: string;
  cycle: {
    key: string;
    label: string;
    startsOn: string;
    endsOn: string;
    dayIndex: number;
    totalDays: number;
    daysLeft: number;
    isCurrent: boolean;
  };
  provisional: boolean;
  prevCycleKey: string | null;
  prevIncomeCents: number | null;
  limitPct: number | null;
  spendLimitCents: number | null;
  spentCents: number;
  spentPct: number | null;
  remainingCents: number | null;
  pace: {
    prevCycleKey: string | null;
    prevSameDayDate: string | null;
    spentToDateCents: number;
    prevSameDaySpentCents: number;
    deltaPct: number | null;
  } | null;
  dailyTargetCents: number | null;
  targetComputedOn: string | null;
  canSpendTodayCents: number | null;
  canSpendDiffCents: number | null;
  shortfallCents: number | null;
  recurring: { totalCents: number | null; pendingCents: number };
  deposit: {
    pendingCents: number;
    balanceCents: number;
    overdraftCents: number;
    neededCents: number;
    balancesAt: string | null;
    balanceBanks: string[];
    balanceClosedAt: string | null;
  } | null;
};

export type SaldoDoBanco = { name: string; balanceCents: number; overdraftCents: number; balanceAt: string };

export type EntradaDoResumo = {
  cycle: Ciclo;
  prevCycle: Ciclo | null;
  provisional: boolean;
  // A fotografia (gravada ou provisória). Nulos quando o ciclo passado não tem fotografia.
  snapshot: {
    prevIncomeCents: number | null;
    limitPct: number | null;
    spendLimitCents: number | null;
    recurringCents: number | null;
    dailyTargetCents: number | null;
    targetComputedOn: string | null;
  };
  spentCents: number;
  spentToDateCents: number;
  prevSameDaySpentCents: number;
  recurringPendingCents: number;
  // Só no ciclo de hoje.
  pendingCents: number;
  banks: SaldoDoBanco[];
  balanceClosedAt: string | null;
};

export function buildCycleSummary(e: EntradaDoResumo, today: string): CycleSummary {
  const { cycle, snapshot: s } = e;
  const isCurrent = cycle.startsOn <= today && today <= cycle.endsOn;
  const limit = s.spendLimitCents;
  const spent = e.spentCents;
  const daysLeft = isCurrent ? daysLeftIncludingToday(today, cycle) : 0;

  const canSpendToday =
    limit === null || !isCurrent ? null : divRound(limit - spent - e.recurringPendingCents, daysLeft);
  const canSpendDiff =
    canSpendToday === null || s.dailyTargetCents === null ? null : canSpendToday - s.dailyTargetCents;

  let pace: CycleSummary["pace"] = null;
  if (isCurrent) {
    const prevSameDayDate = e.prevCycle ? sameDayInPrevious(dayIndex(today, cycle), e.prevCycle) : null;
    pace = {
      prevCycleKey: e.prevCycle?.key ?? null,
      prevSameDayDate,
      spentToDateCents: e.spentToDateCents,
      prevSameDaySpentCents: e.prevSameDaySpentCents,
      deltaPct:
        e.prevCycle && e.prevSameDaySpentCents > 0
          ? divRound((e.spentToDateCents - e.prevSameDaySpentCents) * 100, e.prevSameDaySpentCents)
          : null,
    };
  }

  let deposit: CycleSummary["deposit"] = null;
  if (isCurrent) {
    const balanceCents = e.banks.reduce((soma, b) => soma + b.balanceCents, 0);
    const overdraftCents = e.banks.reduce((soma, b) => soma + b.overdraftCents, 0);
    deposit = {
      pendingCents: e.pendingCents,
      balanceCents,
      overdraftCents,
      neededCents: e.pendingCents - balanceCents + overdraftCents,
      balancesAt: e.banks.reduce<string | null>(
        (m, b) => (m === null || b.balanceAt > m ? b.balanceAt : m),
        null,
      ),
      balanceBanks: e.banks.map((b) => b.name),
      balanceClosedAt: e.balanceClosedAt,
    };
  }

  return {
    today,
    cycle: {
      key: cycle.key,
      label: cycleLabel(cycle.key),
      startsOn: cycle.startsOn,
      endsOn: cycle.endsOn,
      dayIndex: isCurrent ? dayIndex(today, cycle) : totalDays(cycle),
      totalDays: totalDays(cycle),
      daysLeft,
      isCurrent,
    },
    provisional: e.provisional,
    prevCycleKey: e.prevCycle?.key ?? null,
    prevIncomeCents: s.prevIncomeCents,
    limitPct: s.limitPct,
    spendLimitCents: limit,
    spentCents: spent,
    // Limite zero (percentuais zerados) nao divide: sem percentual.
    spentPct: limit === null || limit === 0 ? null : divRound(spent * 100, limit),
    remainingCents: limit === null ? null : limit - spent,
    pace,
    dailyTargetCents: s.dailyTargetCents,
    targetComputedOn: s.targetComputedOn,
    canSpendTodayCents: canSpendToday,
    canSpendDiffCents: canSpendDiff,
    shortfallCents:
      limit === null || !isCurrent ? null : Math.max(0, spent + e.recurringPendingCents - limit),
    recurring: { totalCents: s.recurringCents, pendingCents: e.recurringPendingCents },
    deposit,
  };
}
