import { MoneyText } from "../../components/ui/money-text";
import { COR_DO_ARCO, COR_DO_ESTOURO, type ModeloDoInicio } from "./view-model";

// Anel do gasto do ciclo (meio círculo): arco preenchido até min(P, 100); acima de 100% o arco fica vermelho.
const ARCO = "M 20 110 A 90 90 0 0 1 200 110";

export function CycleRing({ anel }: { anel: ModeloDoInicio["anel"] }) {
  return (
    <div className="relative mx-auto w-full max-w-[260px] text-center text-white">
      <svg
        viewBox="0 0 220 120"
        className="w-full"
        role="img"
        aria-label={anel.pct === null ? "Sem limite neste ciclo" : `${anel.pct}% do limite`}
      >
        <path d={ARCO} fill="none" stroke="rgba(255,255,255,0.28)" strokeWidth={14} strokeLinecap="round" />
        {anel.preenchimento > 0 && (
          <path
            d={ARCO}
            fill="none"
            stroke={anel.estourou ? COR_DO_ESTOURO : "#FFFFFF"}
            data-arco={anel.estourou ? "estouro" : "normal"}
            data-fill={anel.preenchimento}
            strokeWidth={14}
            strokeLinecap="round"
            pathLength={100}
            strokeDasharray={`${anel.preenchimento} 100`}
          />
        )}
      </svg>
      <div className="-mt-[74px] pb-1">
        <p className="text-[12px] font-bold text-white/82">Gasto do ciclo</p>
        <p className="text-[34px] leading-tight font-extrabold">
          <MoneyText texto={anel.gasto} />
        </p>
        <p className="text-[13px] font-semibold text-white/82">
          <MoneyText texto={anel.limite} />
        </p>
      </div>
      <div className="mt-2 flex justify-between px-3 text-[11px] font-bold text-white/70">
        <span>0%</span>
        <span>100%</span>
      </div>
    </div>
  );
}
