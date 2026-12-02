import type { RelatorioDoCiclo } from "../../../shared/api/reports";
import { monthAbbrPt } from "../../../shared/format/dates";
import { MonthBars } from "../../components/charts/MonthBars";
import { compactBRL } from "../../components/charts/scale";
import { Card } from "../../components/ui/card";
import { Money } from "../../components/ui/money";

// Bloco 7: cada cartão mês a mês no ano, todos na mesma escala; os rótulos dos meses só sob o último gráfico.
export function CardsYearCard({ ano, cycleKey }: { ano: RelatorioDoCiclo["cardsYear"]; cycleKey: string }) {
  return (
    <Card className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-[16px] font-extrabold text-ink">Cartões no ano</h2>
        <span className="text-[12px] text-ink-2">mesma escala</span>
      </div>
      {ano.cards.map((cartao, indice) => (
        <div key={cartao.cardId} className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-2 text-[14px] font-bold text-ink">
            <span>{cartao.label}</span>
            <Money cents={cartao.totalCents} />
          </div>
          <MonthBars
            ariaLabel={`${cartao.label}: gasto por mês no ano`}
            maxCents={ano.maxCents}
            idleColor="#DBE3DF"
            showLabels={indice === ano.cards.length - 1}
            badge={{
              key: cycleKey,
              text: compactBRL(cartao.byMonth[ano.months.indexOf(cycleKey)] ?? 0),
            }}
            bars={ano.months.map((mes, i) => ({
              key: mes,
              label: monthAbbrPt(`${mes}-01`),
              valueCents: cartao.byMonth[i] ?? 0,
              variant: "closed" as const,
              selected: mes === cycleKey,
              ariaLabel: `${monthAbbrPt(`${mes}-01`)}: ${compactBRL(cartao.byMonth[i] ?? 0)}`,
            }))}
          />
        </div>
      ))}
    </Card>
  );
}
