import { GlassBubble } from "@/components/ui/glass-bubble";
import { Money } from "@/components/ui/money";
import type { RendaDoCicloResposta } from "../../../shared/income";
import { proporcoesDaBarra } from "./format";

type Props = Pick<
  RendaDoCicloResposta,
  "totalCents" | "brazilSalariesCents" | "variableCents" | "keptUsdInvestedCents"
>;

// Renda total do ciclo: o total do servidor e a barra em três trechos (a conta da barra é só de largura).
export function IncomeTotalCard({
  totalCents,
  brazilSalariesCents,
  variableCents,
  keptUsdInvestedCents,
}: Props) {
  const larguras = proporcoesDaBarra(brazilSalariesCents, variableCents, keptUsdInvestedCents);
  const trechos = [
    { nome: "Salários no Brasil", cents: brazilSalariesCents, cor: "#FFFFFF", largura: larguras[0] },
    { nome: "Variável", cents: variableCents, cor: "#FFC27A", largura: larguras[1] },
    { nome: "Em dólar · investido", cents: keptUsdInvestedCents, cor: "#9FD8FF", largura: larguras[2] },
  ];

  return (
    <GlassBubble className="flex flex-col gap-3.5 p-[18px]">
      <div className="flex flex-col gap-0.5">
        <span className="text-[11px] font-extrabold uppercase tracking-[1.3px] text-white/82">
          Renda total do ciclo
        </span>
        <Money cents={totalCents} className="text-[36px] font-extrabold tracking-[-0.5px]" />
      </div>
      <div aria-hidden="true" className="flex h-2 gap-[3px]" data-testid="barra-da-renda">
        {trechos
          .filter((trecho) => trecho.largura > 0)
          .map((trecho) => (
            <div
              key={trecho.nome}
              className="rounded"
              style={{ width: `${trecho.largura}%`, background: trecho.cor }}
            />
          ))}
      </div>
      <dl className="grid grid-cols-3 gap-2">
        {trechos.map((trecho) => (
          <div key={trecho.nome} className="flex min-w-0 flex-col gap-[3px]">
            <dt className="flex items-center gap-1.5 text-[11px] font-bold leading-tight text-white/82">
              <span
                aria-hidden="true"
                className="size-2 shrink-0 rounded"
                style={{ background: trecho.cor }}
              />
              {trecho.nome}
            </dt>
            <dd>
              <Money cents={trecho.cents} className="text-[16px] font-extrabold" />
            </dd>
          </div>
        ))}
      </dl>
    </GlassBubble>
  );
}
