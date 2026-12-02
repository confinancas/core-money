import { posicaoDaBarra } from "../../screens/relatorio/view-model";

// Linha do planejado × realizado (TASK-1001): trilho de 6 px, barra da cor do tipo (cheia = 50% da renda) e um traço
// escuro de 2 × 14 px no plano. Sem realizado (renda zero), só o trilho e o traço.
export function PlanActualRow({
  color,
  planPct,
  realizedPct,
  ariaLabel,
}: {
  color: string;
  planPct: number;
  realizedPct: number | null;
  ariaLabel: string;
}) {
  return (
    <div role="img" aria-label={ariaLabel} className="relative flex h-3.5 items-center">
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#EDF1EF]">
        <div
          data-barra="realizado"
          className="h-full rounded-full"
          style={{ width: `${posicaoDaBarra(realizedPct)}%`, backgroundColor: color }}
        />
      </div>
      <span
        data-barra="plano"
        className="absolute top-0 h-3.5 w-0.5 -translate-x-1/2 bg-[#18221E]"
        style={{ left: `${posicaoDaBarra(planPct)}%` }}
      />
    </div>
  );
}
